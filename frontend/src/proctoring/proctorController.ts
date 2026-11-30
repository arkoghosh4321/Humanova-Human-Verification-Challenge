import type { AudioMonitor } from '../audio/audioMonitor'
import { createValidator, type ChallengeValidator } from '../challenges/challengeValidator'
import { CHALLENGE_META, type ChallengeResult, type ChallengeSpec, type ChallengeType } from '../challenges/challengeTypes'
import { makeSpec } from '../challenges/planner'
import { pick } from '../challenges/random'
import { toSpec, type MonitorStatus, type MonitoringEventType, type ProctorStatus, type SessionClient } from '../services/sessionService'
import { useVerification } from '../store/verificationStore'
import type { SpoofMonitor } from '../vision/spoofInference'
import type { FrameAnalysis } from '../vision/types'
import type { VisionEngine } from '../vision/visionEngine'
import { ProctorEngine, type ProctorEvent } from './proctorEngine'

/** Mirrors backend/app/engine/proctor_policy.py — used only when the server is unreachable. */
const LOCAL_RULES: Record<MonitoringEventType, [number, 'minor' | 'major', string]> = {
  gaze_away: [1, 'minor', 'Please keep your eyes on the screen.'],
  look_away: [1, 'minor', 'Please face the screen.'],
  background_noise: [1, 'minor', 'Background noise detected — please move to a quiet place.'],
  no_face: [2, 'minor', 'Your face is not visible — please return to the camera.'],
  frequent_head_movement: [3, 'major', 'Frequent head movement detected. This is being recorded.'],
  frequent_eye_movement: [3, 'major', 'Repeated eye movement away from the screen detected. This is being recorded.'],
  multiple_faces: [4, 'major', 'Another person is visible. Only the candidate may be present.'],
  foreign_speech: [4, 'major', 'Another voice was detected. Only the candidate may speak.'],
  spoof_suspected: [4, 'major', 'Your camera image looks like a photo or a screen. Please make sure you are live in front of the camera.'],
  spot_check_failed: [6, 'major', 'The live check was not completed correctly.'],
  spot_check_passed: [0, 'minor', 'Live check passed — thank you.'],
}
const LOCAL_FLAG_POINTS = 12
const LOCAL_FLAG_ON_REPEAT: Partial<Record<MonitoringEventType, number>> = { multiple_faces: 2, foreign_speech: 2, spoof_suspected: 2, spot_check_failed: 1 }
const SPOT_CHECK_TYPES: ChallengeType[] = ['turn_left', 'turn_right', 'look_up', 'look_down']

export const EVENT_LABEL: Record<MonitoringEventType, string> = {
  gaze_away: 'Eyes off screen',
  look_away: 'Looked away',
  background_noise: 'Background noise',
  no_face: 'Left the frame',
  frequent_head_movement: 'Frequent head movement',
  frequent_eye_movement: 'Eye signalling',
  multiple_faces: 'Another person',
  foreign_speech: 'Another voice',
  spoof_suspected: 'Screen or photo suspected',
  spot_check_failed: 'Live check failed',
  spot_check_passed: 'Live check passed',
}

interface ActiveSpotCheck {
  spec: ChallengeSpec
  validator: ChallengeValidator
  startT: number | null
  qualitySum: number
  qualityN: number
  lastPatch: number
  unsub: () => void
}

/**
 * Runs the monitored phase: feeds frames and anti-spoof scores to the detector, reports
 * each event to the server (which scores it and decides the action), shows warnings, and
 * runs surprise live checks the server issues when the camera image looks like a photo or screen.
 */
export class ProctorController {
  private detector: ProctorEngine | null = null
  private unsub: (() => void) | null = null
  private unsubSpoof: (() => void) | null = null
  private liveTimer = 0
  private spot: ActiveSpotCheck | null = null
  private localChecks: number[] = []
  private readonly engine: VisionEngine
  private readonly audio: AudioMonitor | null
  private readonly spoof: SpoofMonitor | null
  private readonly client: SessionClient | null

  constructor(engine: VisionEngine, audio: AudioMonitor | null, client: SessionClient | null, spoof: SpoofMonitor | null = null) {
    this.engine = engine
    this.audio = audio
    this.client = client
    this.spoof = spoof
  }

  private get store() {
    return useVerification.getState()
  }

  async start() {
    const s = this.store
    s.resetProctor()
    s.patchProctor({ phase: 'calibrating', mode: this.client ? 'server' : 'local', startedAt: Date.now() })
    if (this.client) {
      try {
        this.applyStatus(await this.client.monitorStart())
        s.log('pass', 'session', 'Continuous monitoring started on the server')
      } catch (err) {
        s.patchProctor({ mode: 'local' })
        s.log('warn', 'session', `Server monitoring unavailable (${(err as Error).message}) — scoring locally`)
      }
    } else {
      s.log('warn', 'session', 'Offline session — monitoring is scored locally')
    }
    if (!this.audio?.latest) s.log('warn', 'vision', 'Microphone not active — voice and noise monitoring disabled')
    if (!this.spoof?.ready) s.log('warn', 'vision', 'Anti-spoof model not ready — screen/photo monitoring disabled')

    const detector = new ProctorEngine((e) => void this.onEvent(e), () => this.audio?.latest ?? null)
    this.detector = detector
    this.unsub = this.engine.subscribe(detector.onFrame)
    this.unsubSpoof = this.spoof?.subscribe((sample) => detector.onSpoof(sample)) ?? null
    this.liveTimer = window.setInterval(() => {
      const d = this.detector
      if (!d) return
      const st = this.store
      if (st.proctor.phase === 'calibrating' && d.calibrated) {
        st.patchProctor({ phase: 'running' })
        st.log('info', 'vision', 'Monitoring calibrated to your screen position')
      }
      st.patchProctor({ live: { ...d.live } })
    }, 150)
  }

  private teardownLoops() {
    this.unsub?.()
    this.unsub = null
    this.unsubSpoof?.()
    this.unsubSpoof = null
    clearInterval(this.liveTimer)
    this.spot?.unsub()
    this.spot = null
    this.store.patchProctor({ spotCheck: null })
  }

  async stop() {
    this.teardownLoops()
    this.detector = null
    const s = this.store
    if (s.proctor.phase === 'idle' || s.proctor.phase === 'ended') return
    s.patchProctor({ phase: 'ended', live: null })
    if (this.client && s.proctor.mode === 'server') {
      try {
        this.applyStatus(await this.client.monitorEnd())
        const report = await this.client.fetchReport()
        s.patchRun({ report })
      } catch {
        s.log('warn', 'session', 'Could not close monitoring on the server')
      }
    }
    s.log('info', 'session', `Monitoring ended · ${s.proctor.status} · ${s.proctor.points} pts`)
  }

  /** Fire-and-forget end, for page unload / sensor stop. */
  abandon() {
    this.teardownLoops()
    if (this.client && this.store.proctor.phase !== 'ended' && this.store.proctor.mode === 'server') {
      this.client.monitorEnd().catch(() => {})
    }
  }

  private applyStatus(m: MonitorStatus) {
    this.store.patchProctor({ status: m.status, points: m.points, flagPoints: m.flag_points, counts: m.counts })
  }

  /** Offline fallback scoring, mirroring the server's rules. Returns true if this event flagged the session. */
  private scoreLocally(kind: MonitoringEventType): boolean {
    const s = this.store
    const counts = { ...s.proctor.counts, [kind]: (s.proctor.counts[kind] ?? 0) + 1 }
    const points = s.proctor.points + LOCAL_RULES[kind][0]
    const repeated = Object.entries(LOCAL_FLAG_ON_REPEAT).some(([k, n]) => (counts[k] ?? 0) >= (n ?? Infinity))
    const wasFlagged = s.proctor.status === 'FLAGGED'
    const status: ProctorStatus = points >= LOCAL_FLAG_POINTS || repeated ? 'FLAGGED' : points > 0 ? 'WARNED' : s.proctor.status
    s.patchProctor({ counts, points, status, flagPoints: LOCAL_FLAG_POINTS })
    return status === 'FLAGGED' && !wasFlagged
  }

  private async onEvent(e: ProctorEvent) {
    const s = this.store
    const [, severity, localMsg] = LOCAL_RULES[e.type]
    s.pushProctorEvent({ ...e, t: Date.now() })

    let message = localMsg
    let flagged = false
    let serverOk = false
    if (this.client && s.proctor.mode === 'server') {
      try {
        const r = await this.client.monitorEvent({ type: e.type, at_ms: e.atMs, duration_ms: e.durationMs, detail: e.detail })
        this.applyStatus(r)
        message = r.message ?? localMsg
        flagged = r.action === 'flag'
        serverOk = true
        if (r.spot_check) this.startSpotCheck(toSpec(r.spot_check))
      } catch {
        /* fall through to local scoring */
      }
    }
    if (!serverOk) {
      flagged = this.scoreLocally(e.type)
      if (e.type === 'spoof_suspected') this.maybeLocalSpotCheck()
    }

    s.patchProctor({ warning: { id: `${e.type}-${e.atMs}`, message: flagged && !serverOk ? `${message} This session has been flagged for review.` : message, severity, flagged } })
    s.log(severity === 'major' ? 'fail' : 'warn', 'vision', `${EVENT_LABEL[e.type]} · ${e.detail}`)
    if (flagged) s.log('fail', 'policy', 'Monitoring status → FLAGGED for human review')
  }

  // ── Surprise live check ──────────────────────────────────────
  private maybeLocalSpotCheck() {
    const now = Date.now()
    this.localChecks = this.localChecks.filter((t) => now - t < 60 * 60_000)
    const last = this.localChecks.at(-1)
    if (this.spot || this.localChecks.length >= 3 || (last && now - last < 60_000)) return
    this.localChecks.push(now)
    this.startSpotCheck(makeSpec(pick(SPOT_CHECK_TYPES), { purpose: 'spot_check', timeoutMs: 8000 }))
  }

  private startSpotCheck(spec: ChallengeSpec) {
    if (this.spot) return
    const s = this.store
    const validator = createValidator(spec, { audio: this.audio ? () => this.audio!.latest : undefined })
    if (this.detector) this.detector.motionPaused = true
    const active: ActiveSpotCheck = { spec, validator, startT: null, qualitySum: 0, qualityN: 0, lastPatch: 0, unsub: () => {} }
    this.spot = active
    s.patchProctor({ spotCheck: { spec, progress: 0, remainingMs: spec.timeoutMs } })
    s.log('agent', 'policy', `Live check issued · ${CHALLENGE_META[spec.type].instruction}`)
    active.unsub = this.engine.subscribe((f) => this.tickSpotCheck(f))
  }

  private tickSpotCheck(f: FrameAnalysis) {
    const sp = this.spot
    if (!sp) return
    sp.startT ??= f.timestamp
    const elapsed = f.timestamp - sp.startT
    sp.qualitySum += f.quality.score
    sp.qualityN++
    const tick = sp.validator.update(f, elapsed)
    if (f.timestamp - sp.lastPatch > 80) {
      sp.lastPatch = f.timestamp
      this.store.patchProctor({ spotCheck: { spec: sp.spec, progress: tick.progress, remainingMs: Math.max(0, sp.spec.timeoutMs - elapsed) } })
    }
    if (tick.done || elapsed >= sp.spec.timeoutMs) void this.finishSpotCheck(elapsed)
  }

  private async finishSpotCheck(elapsed: number) {
    const sp = this.spot
    if (!sp) return
    this.spot = null
    sp.unsub()
    if (this.detector) this.detector.motionPaused = false
    const s = this.store
    s.patchProctor({ spotCheck: null })

    const outcome = sp.validator.finalize()
    const result: ChallengeResult = {
      id: sp.spec.id, type: sp.spec.type, category: sp.spec.category, passed: outcome.passed,
      durationMs: Math.round(elapsed), qualityScore: sp.qualityN ? sp.qualitySum / sp.qualityN : 0,
      failureReason: outcome.failureReason, evidence: outcome.evidence,
    }

    let passed = outcome.passed
    let message = LOCAL_RULES[passed ? 'spot_check_passed' : 'spot_check_failed'][2]
    let flagged = false
    if (this.client && s.proctor.mode === 'server' && sp.spec.nonce) {
      try {
        const r = await this.client.monitorSpotCheck(sp.spec, result)
        this.applyStatus(r)
        passed = r.action === 'ok' // the server's own validation decides
        message = r.message ?? message
        flagged = r.action === 'flag'
      } catch {
        flagged = this.scoreLocally(passed ? 'spot_check_passed' : 'spot_check_failed')
      }
    } else {
      flagged = this.scoreLocally(passed ? 'spot_check_passed' : 'spot_check_failed')
      if (flagged) message = `${message} This session has been flagged for review.`
    }

    const kind: MonitoringEventType = passed ? 'spot_check_passed' : 'spot_check_failed'
    const startedAt = s.proctor.startedAt ?? Date.now()
    s.pushProctorEvent({ type: kind, atMs: Date.now() - startedAt, durationMs: result.durationMs, detail: `${CHALLENGE_META[sp.spec.type].title}${passed ? '' : ` — ${outcome.failureReason ?? 'not completed'}`}`, t: Date.now() })
    s.patchProctor({ warning: { id: `${kind}-${sp.spec.id}`, message, severity: passed ? 'ok' : 'major', flagged } })
    s.log(passed ? 'pass' : 'fail', 'policy', `Live check ${passed ? 'passed' : 'failed'} · ${CHALLENGE_META[sp.spec.type].title}`)
    if (flagged) s.log('fail', 'policy', 'Monitoring status → FLAGGED for human review')
  }
}
