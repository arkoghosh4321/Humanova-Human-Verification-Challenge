import type { AudioMonitor } from '../audio/audioMonitor'
import type { MonitorStatus, ProctorEventType, ProctorStatus, SessionClient } from '../services/sessionService'
import { useVerification } from '../store/verificationStore'
import type { VisionEngine } from '../vision/visionEngine'
import { ProctorEngine, type ProctorEvent } from './proctorEngine'

/** Mirrors backend/app/engine/proctor_policy.py — used only when the server is unreachable. */
const LOCAL_RULES: Record<ProctorEventType, [number, 'minor' | 'major', string]> = {
  gaze_away: [1, 'minor', 'Please keep your eyes on the screen.'],
  look_away: [1, 'minor', 'Please face the screen.'],
  background_noise: [1, 'minor', 'Background noise detected — please move to a quiet place.'],
  no_face: [2, 'minor', 'Your face is not visible — please return to the camera.'],
  frequent_head_movement: [3, 'major', 'Frequent head movement detected. This is being recorded.'],
  frequent_eye_movement: [3, 'major', 'Repeated eye movement away from the screen detected. This is being recorded.'],
  multiple_faces: [4, 'major', 'Another person is visible. Only the candidate may be present.'],
  foreign_speech: [4, 'major', 'Another voice was detected. Only the candidate may speak.'],
}
const LOCAL_FLAG_POINTS = 12

export const EVENT_LABEL: Record<ProctorEventType, string> = {
  gaze_away: 'Eyes off screen',
  look_away: 'Looked away',
  background_noise: 'Background noise',
  no_face: 'Left the frame',
  frequent_head_movement: 'Frequent head movement',
  frequent_eye_movement: 'Eye signalling',
  multiple_faces: 'Another person',
  foreign_speech: 'Another voice',
}

/**
 * Runs the monitored phase: feeds frames to the detector, reports each event to
 * the server (which scores it and decides the action), and shows the warning.
 */
export class ProctorController {
  private detector: ProctorEngine | null = null
  private unsub: (() => void) | null = null
  private liveTimer = 0
  private readonly engine: VisionEngine
  private readonly audio: AudioMonitor | null
  private readonly client: SessionClient | null

  constructor(engine: VisionEngine, audio: AudioMonitor | null, client: SessionClient | null) {
    this.engine = engine
    this.audio = audio
    this.client = client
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

    this.detector = new ProctorEngine((e) => void this.onEvent(e), () => this.audio?.latest ?? null)
    this.unsub = this.engine.subscribe(this.detector.onFrame)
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

  async stop() {
    this.unsub?.()
    this.unsub = null
    clearInterval(this.liveTimer)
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
    this.unsub?.()
    clearInterval(this.liveTimer)
    if (this.client && this.store.proctor.phase !== 'ended' && this.store.proctor.mode === 'server') {
      this.client.monitorEnd().catch(() => {})
    }
  }

  private applyStatus(m: MonitorStatus) {
    this.store.patchProctor({ status: m.status, points: m.points, flagPoints: m.flag_points, counts: m.counts })
  }

  private async onEvent(e: ProctorEvent) {
    const s = this.store
    const [pts, severity, localMsg] = LOCAL_RULES[e.type]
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
      } catch {
        /* fall through to local scoring */
      }
    }
    if (!serverOk) {
      const counts = { ...s.proctor.counts, [e.type]: (s.proctor.counts[e.type] ?? 0) + 1 }
      const points = s.proctor.points + pts
      const wasFlagged = s.proctor.status === 'FLAGGED'
      const status: ProctorStatus = points >= LOCAL_FLAG_POINTS || (counts.foreign_speech ?? 0) >= 2 || (counts.multiple_faces ?? 0) >= 2 ? 'FLAGGED' : 'WARNED'
      s.patchProctor({ counts, points, status, flagPoints: LOCAL_FLAG_POINTS })
      flagged = status === 'FLAGGED' && !wasFlagged
      if (flagged) message = `${message} This session has been flagged for review.`
    }

    s.patchProctor({ warning: { id: `${e.type}-${e.atMs}`, message, severity, flagged } })
    s.log(severity === 'major' ? 'fail' : 'warn', 'vision', `${EVENT_LABEL[e.type]} · ${e.detail}`)
    if (flagged) s.log('fail', 'policy', 'Monitoring status → FLAGGED for human review')
  }
}
