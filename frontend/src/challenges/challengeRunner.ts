import { NetworkError } from '../services/api'
import { useVerification } from '../store/verificationStore'
import type { FrameAnalysis } from '../vision/types'
import type { SpoofMonitor } from '../vision/spoofInference'
import type { VisionEngine } from '../vision/visionEngine'
import { CHALLENGE_META, type ChallengeResult, type ChallengeSpec, type Directive } from './challengeTypes'
import { createValidator, dotPosition, type ChallengeValidator } from './challengeValidator'
import type { AudioMonitor } from '../audio/audioMonitor'
import type { SessionClient } from '../services/sessionService'
import { connectPlanner, LocalPlanner, ServerPlanner, type Planner } from './planner'

const COUNTDOWN_MS = 2400
const REVIEW_MS = 1100

/**
 * Executes challenges chosen by a Planner (the backend agent, or local fallback).
 * It never decides what to ask or what the outcome is — it measures, reports, and
 * waits for the next directive. Time accrues only while exactly one face is visible.
 */
export class ChallengeRunner {
  private unsub: (() => void) | null = null
  private planner: Planner | null = null
  private validator: ChallengeValidator | null = null
  private pending: Directive | null = null
  private activeElapsed = 0
  private lastT = 0
  private phaseEndsAt = 0
  private qualitySum = 0
  private qualityN = 0
  private lastPatch = 0
  private generation = 0
  private activeStartT = 0
  private readonly engine: VisionEngine
  private readonly spoof: SpoofMonitor | null
  private readonly audio: AudioMonitor | null

  constructor(engine: VisionEngine, spoof: SpoofMonitor | null, audio: AudioMonitor | null = null) {
    this.engine = engine
    this.spoof = spoof
    this.audio = audio
  }

  /** The server session client, for continuous monitoring after a PASS_CHECKS decision. */
  get serverClient(): SessionClient | null {
    return this.planner instanceof ServerPlanner ? this.planner.client : null
  }

  private get store() {
    return useVerification.getState()
  }

  private current(): ChallengeSpec | undefined {
    const { sequence, index } = this.store.run
    return sequence[index]
  }

  async start() {
    this.cancel()
    const gen = ++this.generation
    this.store.resetRun()
    this.store.resetProctor()
    this.store.patchRun({ phase: 'thinking' })
    this.store.log('info', 'session', 'Opening verification session')

    const { planner, fallbackReason } = await connectPlanner()
    if (gen !== this.generation) return
    this.planner = planner
    this.store.patchRun({ mode: planner.mode, sessionId: planner.sessionId })
    if (fallbackReason) {
      this.store.log('warn', 'session', `Backend unavailable (${fallbackReason}) — running offline with local rules`)
    } else {
      this.store.log('pass', 'session', `Server session ${planner.sessionId.slice(0, 8)}… opened · agent online`)
    }

    try {
      const first = await planner.begin()
      if (gen !== this.generation) return
      this.unsub = this.engine.subscribe(this.onFrame)
      this.apply(first, performance.now())
    } catch (err) {
      this.fail(err)
    }
  }

  cancel() {
    this.generation++
    this.unsub?.()
    this.unsub = null
    this.validator = null
    this.pending = null
  }

  /** Target position for the follow-dot overlay, or null when not applicable. */
  dotX(): number | null {
    const spec = this.current()
    const { phase } = this.store.run
    if (!spec?.params || (phase !== 'active' && phase !== 'paused')) return null
    return dotPosition(spec.params, this.activeElapsed)
  }

  // ── Directive handling ─────────────────────────────────────
  private apply(d: Directive, now: number) {
    this.store.appendTrace(d.trace)
    if (d.kind === 'decision') {
      const { status, source } = d.decision
      this.store.patchRun({ phase: 'complete', decision: d.decision, progress: 0 })
      this.store.log(status === 'PASS_CHECKS' ? 'pass' : status === 'ESCALATE' ? 'fail' : 'warn', 'policy', `${source === 'server' ? 'Policy engine' : 'Local rules'} → ${status}`)
      const planner = this.planner
      this.cancel()
      planner?.fetchReport?.()
        .then((report) => this.store.patchRun({ report }))
        .catch(() => this.store.log('warn', 'session', 'Could not fetch the session report'))
      return
    }
    const run = this.store.run
    const sequence = [...run.sequence, d.spec]
    this.store.patchRun({ phase: 'countdown', sequence, index: sequence.length - 1, progress: 0 })
    this.phaseEndsAt = now + COUNTDOWN_MS
    if (d.spec.purpose && d.spec.purpose !== 'required') {
      this.store.log('agent', 'policy', `Agent issued ${d.spec.purpose}: ${CHALLENGE_META[d.spec.type].title} — ${d.spec.rationale ?? ''}`)
    }
  }

  private fail(err: unknown) {
    const msg = (err as Error).message
    this.store.log('fail', 'session', `Session error: ${msg}`)
    this.store.patchRun({
      phase: 'complete',
      decision: { status: 'INCONCLUSIVE', explanation: `The session could not continue: ${msg}`, rules: [], riskScore: null, satisfied: [], missing: [], spoof: null, source: 'local' },
    })
    this.cancel()
  }

  private async submit(spec: ChallengeSpec, result: ChallengeResult) {
    const gen = this.generation
    const planner = this.planner!
    try {
      const { verdict, directive } = await planner.submit(spec, result)
      if (gen !== this.generation) return
      if (verdict) this.applyVerdict(spec.id, verdict)
      this.pending = directive
    } catch (err) {
      if (gen !== this.generation) return
      if (err instanceof NetworkError && planner.mode === 'server') {
        // Network interruption: keep what we have and continue offline.
        this.store.log('warn', 'session', 'Lost connection to backend — continuing with local rules (result will be provisional)')
        const local = new LocalPlanner(this.store.run.results)
        this.planner = local
        this.store.patchRun({ mode: 'local' })
        this.pending = await local.begin()
      } else {
        this.fail(err)
      }
    }
  }

  private applyVerdict(id: string, server: NonNullable<ChallengeResult['server']>) {
    const results = this.store.run.results.map((r) => (r.id === id ? { ...r, server } : r))
    this.store.patchRun({ results })
    const r = results.find((x) => x.id === id)
    if (!r) return
    const title = CHALLENGE_META[r.type].title
    if (r.spoof && !server.spoofAccepted) this.store.log('warn', 'policy', `Server did not count anti-spoof frames: ${server.spoofNote}`)
    if (server.integrityViolation) this.store.log('fail', 'policy', `Server rejected ${title} evidence: ${server.reason}`)
    else if (server.passed !== r.passed) this.store.log('warn', 'policy', `Server overruled client on ${title}: ${server.passed ? 'satisfied' : server.reason}`)
    else if (server.marginal) this.store.log('agent', 'policy', `Server confirmed ${title}, but only marginally`)
  }

  // ── Frame loop ─────────────────────────────────────────────
  private onFrame = (f: FrameAnalysis) => {
    const { phase } = this.store.run
    if (phase === 'countdown') return this.tickCountdown(f)
    if (phase === 'active' || phase === 'paused') return this.tickActive(f)
    if (phase === 'review' || phase === 'thinking') return this.tickReview(f)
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
    const startT = f.timestamp
    this.validator = createValidator(spec, {
      spoofFrames: this.spoof ? () => this.spoof!.countSince(startT) : undefined,
      audio: this.audio ? () => this.audio!.latest : undefined,
    })
    this.activeElapsed = 0
    this.activeStartT = startT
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
        const multiple = f.faceCount > 1
        const reason = multiple ? 'Multiple faces in view' : 'No face in view'
        this.store.patchRun({ phase: 'paused', pausedReason: reason })
        this.store.log('warn', 'challenge', `Paused · ${reason}`)
        this.planner?.report(multiple ? 'multiple_faces' : 'face_lost', { challenge: spec.type, faces: f.faceCount })
      }
      return
    }
    if (phase === 'paused') {
      this.store.patchRun({ phase: 'active', pausedReason: null })
      this.store.log('info', 'challenge', 'Resumed · single face re-acquired')
      this.planner?.report('challenge_resumed', { challenge: spec.type })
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
      spoof: this.spoof?.summary(this.activeStartT, now) ?? undefined,
    }
    const title = CHALLENGE_META[spec.type].title
    if (result.spoof) {
      this.store.log('info', 'vision', `Anti-spoof · ${result.spoof.frames} frames · mean P(real) ${result.spoof.meanReal.toFixed(2)} · ${Math.round(result.spoof.attackRatio * 100)}% flagged`)
    } else if (this.spoof) {
      this.store.log('warn', 'vision', 'Anti-spoof · no frames scored during this challenge')
    }
    this.store.log(result.passed ? 'pass' : 'fail', 'challenge', result.passed
      ? `${title} measured in ${(result.durationMs / 1000).toFixed(1)}s — sending evidence summary`
      : `${title} not met locally · ${result.failureReason}`)

    this.store.patchRun({ phase: 'review', results: [...this.store.run.results, result], progress: result.passed ? 1 : this.store.run.progress })
    this.phaseEndsAt = now + REVIEW_MS
    this.pending = null
    void this.submit(spec, result)
  }

  private tickReview(f: FrameAnalysis) {
    if (f.timestamp < this.phaseEndsAt) return
    if (!this.pending) {
      if (this.store.run.phase !== 'thinking') this.store.patchRun({ phase: 'thinking' })
      return
    }
    const d = this.pending
    this.pending = null
    this.apply(d, f.timestamp)
  }
}
