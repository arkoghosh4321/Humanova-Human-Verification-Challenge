import type { AudioFrame } from '../audio/audioMonitor'
import type { ProctorEventType } from '../services/sessionService'
import type { FrameAnalysis } from '../vision/types'

/**
 * Continuous behaviour detection for the monitored phase (exam / interview).
 *
 * Each detector needs a condition to persist before it fires, so a blink, a
 * quick glance or a cough never triggers a warning. Thresholds are starting
 * points and should be tuned with real sessions.
 */
export const PROCTOR_LIMITS = {
  calibrateMs: 2000,
  noFaceMs: 2000,
  multiFaceMs: 500,
  // Head pose relative to the candidate's own calibrated "looking at the screen" pose.
  yawDeg: 25,
  pitchDeg: 20,
  lookAwayMs: 1500,
  // Eye gaze (blendshape units, roughly −1…1) while the head still faces the screen.
  gazeX: 0.45,
  gazeDown: -0.35,
  gazeUp: 0.4,
  gazeAwayMs: 2000,
  // Frequency rules over a sliding window.
  windowMs: 60_000,
  headTurnsPerWindow: 4,
  headTurnMinMs: 400,
  glancesPerWindow: 6,
  glanceMinMs: 300,
  // Audio
  foreignSpeechMs: 1500,
  noiseDb: -35,
  noiseMs: 3000,
  // Anti-spoof: mean P(real) over a rolling window. Genuine faces score ~0.94–1.00 on the
  // project webcam, so a sustained average below 0.4 is a strong photo/screen signal.
  spoofWindowMs: 5000,
  spoofMinFrames: 8,
  spoofLow: 0.4,
  spoofRecover: 0.6,
} as const

const L = PROCTOR_LIMITS

export interface ProctorEvent {
  type: ProctorEventType
  /** ms since monitoring started */
  atMs: number
  durationMs: number
  detail: string
}

export interface ProctorLive {
  calibrated: boolean
  face: 'ok' | 'none' | 'multiple'
  head: 'ok' | 'away'
  eyes: 'ok' | 'away'
  speaker: 'silent' | 'candidate' | 'other' | 'unavailable'
  audioDb: number | null
  headTurns60s: number
  glances60s: number
  yawDelta: number | null
  pitchDelta: number | null
  /** Rolling mean anti-spoof P(real) over the last few seconds (null until enough frames). */
  spoofMean: number | null
}

/** Tracks how long a condition has been continuously true and fires once per episode. */
class Sustained {
  private since: number | null = null
  private fired = false
  /** Returns 'fire' when the condition first passes `ms`, 'end' with the episode duration when it clears. */
  update(active: boolean, t: number, ms: number): { fire: boolean; endedMs: number | null } {
    if (active) {
      this.since ??= t
      if (!this.fired && t - this.since >= ms) {
        this.fired = true
        return { fire: true, endedMs: null }
      }
      return { fire: false, endedMs: null }
    }
    const endedMs = this.since !== null ? t - this.since : null
    this.since = null
    this.fired = false
    return { fire: false, endedMs }
  }
  duration(t: number) {
    return this.since === null ? 0 : t - this.since
  }
}

function median(v: number[]) {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? s[s.length >> 1] : 0
}

export class ProctorEngine {
  private startT: number | null = null
  private calib: { yaw: number[]; pitch: number[] } = { yaw: [], pitch: [] }
  private base: { yaw: number; pitch: number } | null = null

  private noFace = new Sustained()
  private multi = new Sustained()
  private lookAway = new Sustained()
  private gazeAway = new Sustained()
  private foreign = new Sustained()
  private noise = new Sustained()

  private headTurns: number[] = []
  private glances: number[] = []
  private mouthHist: { t: number; v: number }[] = []
  private spoofWin: { t: number; p: number }[] = []
  private spoofEpisode = false

  /**
   * While a live check asks the candidate to move their head, head/eye rules are
   * paused so complying with the check can never cost points.
   */
  motionPaused = false

  live: ProctorLive = {
    calibrated: false, face: 'none', head: 'ok', eyes: 'ok', speaker: 'unavailable',
    audioDb: null, headTurns60s: 0, glances60s: 0, yawDelta: null, pitchDelta: null, spoofMean: null,
  }

  /** Anti-spoof samples (≈4 Hz). Fires once per episode of a sustained low score. */
  onSpoof = (s: { t: number; pReal: number }) => {
    this.spoofWin.push({ t: s.t, p: s.pReal })
    while (this.spoofWin.length && s.t - this.spoofWin[0].t > L.spoofWindowMs) this.spoofWin.shift()
    const n = this.spoofWin.length
    const mean = n ? this.spoofWin.reduce((a, x) => a + x.p, 0) / n : 1
    this.live.spoofMean = n >= L.spoofMinFrames ? mean : null
    if (!this.base || n < L.spoofMinFrames) return
    if (!this.spoofEpisode && mean < L.spoofLow) {
      this.spoofEpisode = true
      this.fire('spoof_suspected', s.t, L.spoofWindowMs, `Camera image scored ${mean.toFixed(2)} real over ${n} frames`)
    } else if (this.spoofEpisode && mean >= L.spoofRecover) {
      this.spoofEpisode = false
    }
  }

  private readonly emit: (e: ProctorEvent) => void
  private readonly audio: () => AudioFrame | null

  constructor(emit: (e: ProctorEvent) => void, audio: () => AudioFrame | null) {
    this.emit = emit
    this.audio = audio
  }

  get calibrated() {
    return this.base !== null
  }

  private fire(type: ProctorEventType, t: number, durationMs: number, detail: string) {
    this.emit({ type, atMs: Math.round(t - (this.startT ?? t)), durationMs: Math.round(durationMs), detail })
  }

  onFrame = (f: FrameAnalysis) => {
    const t = f.timestamp
    this.startT ??= t

    // ── Presence ─────────────────────────────────────────────
    const none = this.noFace.update(f.faceCount === 0, t, L.noFaceMs)
    if (none.fire) this.fire('no_face', t, L.noFaceMs, 'Face not visible')
    const many = this.multi.update(f.faceCount > 1, t, L.multiFaceMs)
    if (many.fire) this.fire('multiple_faces', t, L.multiFaceMs, `${f.faceCount} faces in view`)
    this.live.face = f.faceCount === 0 ? 'none' : f.faceCount > 1 ? 'multiple' : 'ok'

    // ── Calibration: the candidate's own "looking at the screen" pose ──
    if (!this.base) {
      if (f.faceCount === 1 && f.pose) {
        this.calib.yaw.push(f.pose.yaw)
        this.calib.pitch.push(f.pose.pitch)
      }
      if (t - this.startT >= L.calibrateMs && this.calib.yaw.length >= 15) {
        this.base = { yaw: median(this.calib.yaw), pitch: median(this.calib.pitch) }
        this.live.calibrated = true
      }
      this.updateAudio(f, t)
      return
    }

    // ── Live check in progress: the candidate was asked to move — don't judge head/eyes ──
    if (this.motionPaused) {
      this.lookAway.update(false, t, L.lookAwayMs)
      this.gazeAway.update(false, t, L.gazeAwayMs)
      this.live.head = 'ok'
      this.live.eyes = 'ok'
      this.updateAudio(f, t)
      return
    }

    // ── Head ────────────────────────────────────────────────
    let headAway = false
    if (f.faceCount === 1 && f.pose) {
      const dy = f.pose.yaw - this.base.yaw
      const dp = f.pose.pitch - this.base.pitch
      this.live.yawDelta = dy
      this.live.pitchDelta = dp
      headAway = Math.abs(dy) > L.yawDeg || Math.abs(dp) > L.pitchDeg
      const dir = Math.abs(dy) > L.yawDeg ? (dy > 0 ? 'left' : 'right') : dp > 0 ? 'up' : 'down'
      const la = this.lookAway.update(headAway, t, L.lookAwayMs)
      if (la.fire) this.fire('look_away', t, L.lookAwayMs, `Head turned ${dir}`)
      if (la.endedMs !== null && la.endedMs >= L.headTurnMinMs) this.headTurns.push(t)
    } else {
      this.lookAway.update(false, t, L.lookAwayMs)
    }
    this.live.head = headAway ? 'away' : 'ok'

    // ── Eyes (only judged while the head faces the screen) ──
    let eyesAway = false
    if (f.faceCount === 1 && f.gaze && !headAway) {
      const g = f.gaze
      eyesAway = Math.abs(g.x) > L.gazeX || g.y < L.gazeDown || g.y > L.gazeUp
      const where = Math.abs(g.x) > L.gazeX ? 'sideways' : g.y < L.gazeDown ? 'down' : 'up'
      const ga = this.gazeAway.update(eyesAway, t, L.gazeAwayMs)
      if (ga.fire) this.fire('gaze_away', t, L.gazeAwayMs, `Eyes looking ${where}`)
      if (ga.endedMs !== null && ga.endedMs >= L.glanceMinMs) this.glances.push(t)
    } else {
      this.gazeAway.update(false, t, L.gazeAwayMs)
    }
    this.live.eyes = eyesAway ? 'away' : 'ok'

    // ── Frequency rules ─────────────────────────────────────
    this.headTurns = this.headTurns.filter((x) => t - x <= L.windowMs)
    this.glances = this.glances.filter((x) => t - x <= L.windowMs)
    this.live.headTurns60s = this.headTurns.length
    this.live.glances60s = this.glances.length
    if (this.headTurns.length >= L.headTurnsPerWindow) {
      this.fire('frequent_head_movement', t, L.windowMs, `${this.headTurns.length} head turns within 60 s`)
      this.headTurns = []
    }
    if (this.glances.length >= L.glancesPerWindow) {
      this.fire('frequent_eye_movement', t, L.windowMs, `${this.glances.length} glances away within 60 s`)
      this.glances = []
    }

    this.updateAudio(f, t)
  }

  /** Voice attribution: speech while the candidate's lips are still is someone else talking. */
  private updateAudio(f: FrameAnalysis, t: number) {
    const a = this.audio()
    if (!a) {
      this.live.speaker = 'unavailable'
      this.live.audioDb = null
      return
    }
    this.live.audioDb = a.rmsDb
    if (f.mouthOpen !== null) this.mouthHist.push({ t, v: f.mouthOpen })
    this.mouthHist = this.mouthHist.filter((m) => t - m.t <= 600)
    const vals = this.mouthHist.map((m) => m.v)
    const mouthMoving = vals.length > 3 && (Math.max(...vals) - Math.min(...vals) > 0.06 || vals.reduce((s, v) => s + v, 0) / vals.length > 0.18)

    const speaker = !a.voice ? 'silent' : f.faceCount === 1 && mouthMoving ? 'candidate' : 'other'
    this.live.speaker = speaker
    if (!this.base) return

    const fs = this.foreign.update(speaker === 'other', t, L.foreignSpeechMs)
    if (fs.fire) this.fire('foreign_speech', t, L.foreignSpeechMs, f.faceCount === 1 ? 'Voice heard while the candidate’s lips were still' : 'Voice heard with no candidate face in view')
    const nz = this.noise.update(a.rmsDb > L.noiseDb && !a.voice, t, L.noiseMs)
    if (nz.fire) this.fire('background_noise', t, L.noiseMs, `Sustained noise at ${a.rmsDb.toFixed(0)} dBFS`)
  }
}
