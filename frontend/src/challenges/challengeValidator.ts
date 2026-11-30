import type { AudioFrame } from '../audio/audioMonitor'
import type { FrameAnalysis } from '../vision/types'
import type { ChallengeSpec, FollowDotParams } from './challengeTypes'

export interface ValidatorTick {
  /** 0–1 visual progress toward completion. */
  progress: number
  /** Validator has reached a terminal state and can be finalised early. */
  done: boolean
}

export interface ValidatorOutcome {
  passed: boolean
  failureReason?: string
  evidence: Record<string, number>
}

export interface ChallengeValidator {
  /** elapsedMs counts only time while a single face is in view. */
  update(frame: FrameAnalysis, elapsedMs: number): ValidatorTick
  finalize(): ValidatorOutcome
}

const BASELINE_MS = 450

function median(values: number[]): number {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

// ── Blink ──────────────────────────────────────────────────────
class BlinkValidator implements ChallengeValidator {
  private blinks = 0
  private readonly required = 2
  update(f: FrameAnalysis): ValidatorTick {
    if (f.blinked) this.blinks++
    return { progress: Math.min(1, this.blinks / this.required), done: this.blinks >= this.required }
  }
  finalize(): ValidatorOutcome {
    const passed = this.blinks >= this.required
    return { passed, failureReason: passed ? undefined : `Detected ${this.blinks} of ${this.required} blinks`, evidence: { blinks: this.blinks } }
  }
}

// ── Head pose (turn / look) ────────────────────────────────────
type Axis = 'yaw' | 'pitch'

class PoseValidator implements ChallengeValidator {
  private baselineSamples: number[] = []
  private baseline: number | null = null
  private peak = 0
  private heldSince: number | null = null
  private readonly axis: Axis
  private readonly sign: 1 | -1
  private readonly threshold: number
  private readonly holdMs = 150

  constructor(axis: Axis, sign: 1 | -1, threshold: number) {
    this.axis = axis
    this.sign = sign
    this.threshold = threshold
  }

  update(f: FrameAnalysis, elapsed: number): ValidatorTick {
    if (!f.pose) return { progress: this.peak / this.threshold, done: false }
    const value = f.pose[this.axis]
    if (this.baseline === null) {
      this.baselineSamples.push(value)
      if (elapsed >= BASELINE_MS) this.baseline = median(this.baselineSamples)
      return { progress: 0, done: false }
    }
    const delta = (value - this.baseline) * this.sign
    this.peak = Math.max(this.peak, delta)
    if (delta >= this.threshold) {
      this.heldSince ??= elapsed
    } else {
      this.heldSince = null
    }
    const held = this.heldSince !== null && elapsed - this.heldSince >= this.holdMs
    return { progress: Math.min(1, Math.max(0, delta) / this.threshold), done: held }
  }

  finalize(): ValidatorOutcome {
    const passed = this.heldSince !== null
    return {
      passed,
      failureReason: passed ? undefined : `Peak ${this.axis} change ${this.peak.toFixed(1)}° — needed ${this.threshold}° in the requested direction`,
      evidence: { peakDeltaDeg: +this.peak.toFixed(2), baselineDeg: +(this.baseline ?? 0).toFixed(2) },
    }
  }
}

// ── Smile ──────────────────────────────────────────────────────
class SmileValidator implements ChallengeValidator {
  private baselineSamples: number[] = []
  private baseline: number | null = null
  private peak = 0
  private heldSince: number | null = null
  private readonly target = 0.55
  private readonly minRise = 0.25

  update(f: FrameAnalysis, elapsed: number): ValidatorTick {
    if (f.smile === null) return { progress: 0, done: false }
    if (this.baseline === null) {
      this.baselineSamples.push(f.smile)
      if (elapsed >= BASELINE_MS) this.baseline = median(this.baselineSamples)
      return { progress: 0, done: false }
    }
    this.peak = Math.max(this.peak, f.smile)
    // Requires a *change*: a face that was already smiling at baseline must rise further.
    const ok = f.smile >= this.target && f.smile - this.baseline >= this.minRise
    if (ok) this.heldSince ??= elapsed
    else this.heldSince = null
    const held = this.heldSince !== null && elapsed - this.heldSince >= 300
    return { progress: Math.min(1, f.smile / this.target), done: held }
  }

  finalize(): ValidatorOutcome {
    const passed = this.heldSince !== null
    return {
      passed,
      failureReason: passed ? undefined : 'Expression change was not strong or sustained enough',
      evidence: { peakSmile: +this.peak.toFixed(3), baselineSmile: +(this.baseline ?? 0).toFixed(3) },
    }
  }
}

// ── Follow moving target ───────────────────────────────────────
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)

/** Target x position (−1…1, screen space) at a given active time. */
export function dotPosition(p: FollowDotParams, elapsedMs: number): number {
  const seg = Math.floor(elapsedMs / p.segmentMs)
  if (seg >= p.waypoints.length - 1) return p.waypoints[p.waypoints.length - 1]
  const local = (elapsedMs - seg * p.segmentMs) / p.segmentMs
  const a = p.waypoints[seg]
  const b = p.waypoints[seg + 1]
  return a + (b - a) * easeInOut(local)
}

export function followDuration(p: FollowDotParams) {
  return (p.waypoints.length - 1) * p.segmentMs + 400
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length
  if (n < 8) return 0
  const mx = xs.reduce((s, v) => s + v, 0) / n
  const my = ys.reduce((s, v) => s + v, 0) / n
  let sxy = 0, sxx = 0, syy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0
}

const range = (v: number[]) => (v.length ? Math.max(...v) - Math.min(...v) : 0)

class FollowDotValidator implements ChallengeValidator {
  private samples: { t: number; yaw: number; gaze: number }[] = []
  private readonly duration: number
  private readonly params: FollowDotParams
  // Humans lag a moving target; test several reaction delays and keep the best fit.
  private static readonly LAGS = [0, 150, 300, 450, 600]

  constructor(params: FollowDotParams) {
    this.params = params
    this.duration = followDuration(params)
  }

  update(f: FrameAnalysis, elapsed: number): ValidatorTick {
    if (f.pose && f.gaze) this.samples.push({ t: elapsed, yaw: f.pose.yaw, gaze: f.gaze.x })
    return { progress: Math.min(1, elapsed / this.duration), done: elapsed >= this.duration }
  }

  finalize(): ValidatorOutcome {
    let bestYaw = 0
    let bestGaze = 0
    for (const lag of FollowDotValidator.LAGS) {
      const usable = this.samples.filter((s) => s.t - lag >= 0)
      const target = usable.map((s) => dotPosition(this.params, s.t - lag))
      // Screen-right is the subject's right; positive yaw is the subject's LEFT → expect negative correlation.
      bestYaw = Math.max(bestYaw, pearson(usable.map((s) => s.yaw), target.map((x) => -x)))
      // Gaze sign is device-relative, so only magnitude is trusted.
      bestGaze = Math.max(bestGaze, Math.abs(pearson(usable.map((s) => s.gaze), target)))
    }
    const yawRange = range(this.samples.map((s) => s.yaw))
    const gazeRange = range(this.samples.map((s) => s.gaze))
    const headFollowed = bestYaw >= 0.6 && yawRange >= 8
    const eyesFollowed = bestGaze >= 0.6 && gazeRange >= 0.2
    const passed = headFollowed || eyesFollowed
    return {
      passed,
      failureReason: passed ? undefined : 'Head and eye movement did not track the target closely enough',
      evidence: {
        headCorrelation: +bestYaw.toFixed(3),
        gazeCorrelation: +bestGaze.toFixed(3),
        yawRangeDeg: +yawRange.toFixed(2),
        gazeRange: +gazeRange.toFixed(3),
        samples: this.samples.length,
      },
    }
  }
}

// ── Texture scan (anti-spoof frame collection) ─────────────────
/**
 * No liveness test: holds the user still so the anti-spoof model can sample frames.
 * Runs for at least `durationMs` AND until `targetFrames` have been scored — field
 * testing showed slow devices scoring as little as one frame in a fixed 3 s window.
 * The runner's timeout (from the server) still bounds it.
 */
class SpoofScanValidator implements ChallengeValidator {
  static readonly TARGET_FRAMES = 8
  private readonly duration: number
  private readonly frames: () => number

  constructor(durationMs: number, frames: () => number) {
    this.duration = durationMs
    this.frames = frames
  }
  update(_f: FrameAnalysis, elapsed: number): ValidatorTick {
    const n = this.frames()
    const progress = Math.min(elapsed / this.duration, n / SpoofScanValidator.TARGET_FRAMES)
    return { progress: Math.min(1, progress), done: elapsed >= this.duration && n >= SpoofScanValidator.TARGET_FRAMES }
  }
  finalize(): ValidatorOutcome {
    return { passed: true, evidence: {} }
  }
}

// ── Speak digits (audio-visual liveness) ───────────────────────
/**
 * Passes when the microphone hears speech AND the mouth movement tracks the
 * loudness of that speech. A friend speaking off-camera, a silent photo, or
 * lips moving without sound all fail. The digits themselves are not transcribed
 * (that would need cloud speech recognition); they make the timing unpredictable.
 */
class SpeakDigitsValidator implements ChallengeValidator {
  static readonly TARGET_VOICED_MS = 1500
  private voicedMs = 0
  private lastElapsed = 0
  private mouth: number[] = []
  private level: number[] = []
  private hadAudio = false
  private readonly audio: () => AudioFrame | null

  constructor(audio: () => AudioFrame | null) {
    this.audio = audio
  }

  update(f: FrameAnalysis, elapsed: number): ValidatorTick {
    const dt = elapsed - this.lastElapsed
    this.lastElapsed = elapsed
    const a = this.audio()
    if (a) {
      this.hadAudio = true
      if (a.voice) this.voicedMs += dt
      if (f.mouthOpen !== null) {
        this.mouth.push(f.mouthOpen)
        this.level.push(Math.max(0, a.rmsDb - a.noiseFloorDb))
      }
    }
    const done = elapsed >= 2500 && this.voicedMs >= SpeakDigitsValidator.TARGET_VOICED_MS && this.mouth.length >= 20
    return { progress: Math.min(1, this.voicedMs / SpeakDigitsValidator.TARGET_VOICED_MS), done }
  }

  finalize(): ValidatorOutcome {
    const corr = pearson(this.mouth, this.level)
    const evidence = { voicedMs: Math.round(this.voicedMs), avCorrelation: +corr.toFixed(3), samples: this.mouth.length }
    if (!this.hadAudio) return { passed: false, failureReason: 'Microphone unavailable', evidence }
    if (this.voicedMs < 800) return { passed: false, failureReason: `Not enough speech detected (${Math.round(this.voicedMs)} ms)`, evidence }
    if (corr < 0.25) return { passed: false, failureReason: `Speech did not match lip movement (r=${corr.toFixed(2)})`, evidence }
    return { passed: true, evidence }
  }
}

export interface ValidatorContext {
  /** Anti-spoof frames scored since this challenge became active. */
  spoofFrames?: () => number
  /** Latest microphone frame, if the microphone is live. */
  audio?: () => AudioFrame | null
}

export function createValidator(spec: ChallengeSpec, ctx: ValidatorContext = {}): ChallengeValidator {
  switch (spec.type) {
    case 'blink_twice': return new BlinkValidator()
    case 'turn_left': return new PoseValidator('yaw', 1, 18)
    case 'turn_right': return new PoseValidator('yaw', -1, 18)
    case 'look_up': return new PoseValidator('pitch', 1, 12)
    case 'look_down': return new PoseValidator('pitch', -1, 12)
    case 'smile': return new SmileValidator()
    case 'follow_dot': return new FollowDotValidator(spec.params!)
    // Without a spoof monitor there is nothing to wait for: report the target as reached.
    case 'spoof_scan': return new SpoofScanValidator(spec.scanMs ?? 3000, ctx.spoofFrames ?? (() => SpoofScanValidator.TARGET_FRAMES))
    case 'speak_digits': return new SpeakDigitsValidator(ctx.audio ?? (() => null))
  }
}
