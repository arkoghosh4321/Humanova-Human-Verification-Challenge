import { useVerification } from '../store/verificationStore'
import type { FrameAnalysis } from '../vision/types'
import type { VisionEngine } from '../vision/visionEngine'
import { CATEGORY_POOL, CHALLENGE_META, type ChallengeCategory, type ChallengeResult, type ChallengeSpec, type ChallengeType, type ProvisionalStatus } from './challengeTypes'
import { createValidator, dotPosition, followDuration, type ChallengeValidator } from './challengeValidator'
import { pick, randomFloat, randomId, shuffle } from './random'

const COUNTDOWN_MS = 2400
const REVIEW_MS = 1100
const DEFAULT_TIMEOUT_MS = 8000
const MAX_RETRIES = 2

function makeSpec(type: ChallengeType): ChallengeSpec {
  const category = CHALLENGE_META[type].category
  if (type === 'follow_dot') {
    // Alternate sides with randomised amplitude so the path cannot be pre-recorded.
    const s = randomFloat() < 0.5 ? -1 : 1
    const amp = () => 0.6 + 0.4 * randomFloat()
    const params = { waypoints: [0, s * amp(), -s * amp(), s * amp()], segmentMs: 1300 }
    return { id: randomId('c_'), type, category, params, timeoutMs: followDuration(params) + 1500 }
  }
  return { id: randomId('c_'), type, category, timeoutMs: DEFAULT_TIMEOUT_MS }
}

/** MVP sequence from the design doc: one head movement, one blink, one follow-target — in random order. */
function buildSequence(): ChallengeSpec[] {
  return shuffle<ChallengeType>([pick(CATEGORY_POOL.head), 'blink_twice', 'follow_dot']).map(makeSpec)
}

function substituteFor(failed: ChallengeSpec): ChallengeSpec {
  const pool = CATEGORY_POOL[failed.category]
  const others = pool.filter((t) => t !== failed.type)
  return makeSpec(others.length ? pick(others) : failed.type)
}

/**
 * Local challenge orchestrator. Every transition is driven by camera-frame
 * timestamps, and time only accrues while exactly one face is visible.
 *
 * NOTE: sequencing and retry choice here are deterministic rules. In Milestone 3
 * the LangGraph agent on the backend takes over "what next", and the policy
 * engine takes over the final status — this class then becomes a pure executor.
 */
export class ChallengeRunner {
  private unsub: (() => void) | null = null
  private validator: ChallengeValidator | null = null
  private activeElapsed = 0
  private lastT = 0
  private phaseEndsAt = 0
  private qualitySum = 0
  private qualityN = 0
  private lastPatch = 0
  private requiredCategories: ChallengeCategory[] = []
  private readonly engine: VisionEngine

  constructor(engine: VisionEngine) {
    this.engine = engine
  }

  private get store() {
    return useVerification.getState()
  }

  private current(): ChallengeSpec | undefined {
    const { sequence, index } = this.store.run
    return sequence[index]
  }

  start() {
    this.cancel()
    const sequence = buildSequence()
    this.requiredCategories = sequence.map((s) => s.category)
    this.store.resetRun()
    this.store.patchRun({ phase: 'countdown', sequence, index: 0 })
    this.phaseEndsAt = performance.now() + COUNTDOWN_MS
    this.store.log('info', 'session', `Challenge sequence generated · ${sequence.map((s) => CHALLENGE_META[s.type].title).join(' → ')}`)
    this.unsub = this.engine.subscribe(this.onFrame)
  }

  cancel() {
    this.unsub?.()
    this.unsub = null
    this.validator = null
  }

  /** Target position for the follow-dot overlay, or null when not applicable. */
  dotX(): number | null {
    const spec = this.current()
    const { phase } = this.store.run
    if (!spec?.params || (phase !== 'active' && phase !== 'paused')) return null
    return dotPosition(spec.params, this.activeElapsed)
  }

  private onFrame = (f: FrameAnalysis) => {
    const { phase } = this.store.run
    if (phase === 'countdown') return this.tickCountdown(f)
    if (phase === 'active' || phase === 'paused') return this.tickActive(f)
    if (phase === 'review') return this.tickReview(f)
  }

  private tickCountdown(f: FrameAnalysis) {
    const remaining = this.phaseEndsAt - f.timestamp
    if (remaining > 0) {
      const countdown = Math.ceil(remaining / 800)
      if (countdown !== this.store.run.countdown) this.store.patchRun({ countdown })
      return
    }
    const spec = this.current()
    if (!spec) return
    this.validator = createValidator(spec)
    this.activeElapsed = 0
    this.lastT = f.timestamp
    this.qualitySum = 0
    this.qualityN = 0
    this.store.patchRun({ phase: 'active', progress: 0, countdown: 0, pausedReason: null })
    this.store.log('info', 'challenge', `Issued · ${CHALLENGE_META[spec.type].instruction}`)
  }

  private tickActive(f: FrameAnalysis) {
    const spec = this.current()
    if (!spec || !this.validator) return
    const { phase } = this.store.run

    if (f.faceCount !== 1) {
      this.lastT = f.timestamp
      if (phase !== 'paused') {
        const reason = f.faceCount === 0 ? 'No face in view' : 'Multiple faces in view'
        this.store.patchRun({ phase: 'paused', pausedReason: reason })
        this.store.log('warn', 'challenge', `Paused · ${reason}`)
      }
      return
    }
    if (phase === 'paused') {
      this.store.patchRun({ phase: 'active', pausedReason: null })
      this.store.log('info', 'challenge', 'Resumed · single face re-acquired')
    }

    this.activeElapsed += f.timestamp - this.lastT
    this.lastT = f.timestamp
    this.qualitySum += f.quality.score
    this.qualityN++

    const tick = this.validator.update(f, this.activeElapsed)
    if (f.timestamp - this.lastPatch > 50) {
      this.lastPatch = f.timestamp
      this.store.patchRun({ progress: tick.progress })
    }
    if (tick.done || this.activeElapsed >= spec.timeoutMs) this.finish(spec, f.timestamp)
  }

  private finish(spec: ChallengeSpec, now: number) {
    const outcome = this.validator!.finalize()
    this.validator = null
    const result: ChallengeResult = {
      id: spec.id,
      type: spec.type,
      category: spec.category,
      passed: outcome.passed,
      durationMs: Math.round(this.activeElapsed),
      qualityScore: this.qualityN ? this.qualitySum / this.qualityN : 0,
      failureReason: outcome.failureReason,
      evidence: outcome.evidence,
    }
    const run = this.store.run
    const title = CHALLENGE_META[spec.type].title
    let sequence = run.sequence
    let retriesUsed = run.retriesUsed

    if (result.passed) {
      this.store.log('pass', 'challenge', `${title} satisfied in ${(result.durationMs / 1000).toFixed(1)}s`)
    } else {
      this.store.log('fail', 'challenge', `${title} not satisfied · ${result.failureReason}`)
      if (retriesUsed < MAX_RETRIES) {
        const sub = substituteFor(spec)
        sequence = [...sequence, sub]
        retriesUsed++
        this.store.log('agent', 'policy', `Retry ${retriesUsed}/${MAX_RETRIES} · issuing substitute "${CHALLENGE_META[sub.type].title}" for ${spec.category} evidence`)
      }
    }

    this.store.patchRun({ phase: 'review', results: [...run.results, result], sequence, retriesUsed, progress: result.passed ? 1 : run.progress })
    this.phaseEndsAt = now + REVIEW_MS
  }

  private tickReview(f: FrameAnalysis) {
    if (f.timestamp < this.phaseEndsAt) return
    const run = this.store.run
    if (run.index + 1 < run.sequence.length) {
      this.store.patchRun({ phase: 'countdown', index: run.index + 1, progress: 0 })
      this.phaseEndsAt = f.timestamp + COUNTDOWN_MS
      return
    }
    const { status, reason } = this.assess(run.results)
    this.store.patchRun({ phase: 'complete', status, statusReason: reason })
    this.store.log(status === 'PASS_CHECKS' ? 'pass' : status === 'ESCALATE' ? 'fail' : 'warn', 'policy', `Provisional status ${status} · ${reason}`)
    this.cancel()
  }

  /** Rule-based provisional assessment. A failed category is never offset by passes elsewhere. */
  private assess(results: ChallengeResult[]): { status: ProvisionalStatus; reason: string } {
    const satisfied = new Set(results.filter((r) => r.passed).map((r) => r.category))
    const missing = this.requiredCategories.filter((c) => !satisfied.has(c))
    if (!missing.length) {
      return { status: 'PASS_CHECKS', reason: 'All required challenge categories satisfied' }
    }
    const failed = results.filter((r) => !r.passed)
    const meanQuality = failed.reduce((s, r) => s + r.qualityScore, 0) / Math.max(1, failed.length)
    if (meanQuality < 0.5) {
      return { status: 'INCONCLUSIVE', reason: `Capture quality too low to judge ${missing.join(', ')} evidence` }
    }
    return { status: 'ESCALATE', reason: `${missing.join(', ')} evidence unsatisfied after ${MAX_RETRIES} retries — route to human review` }
  }
}
