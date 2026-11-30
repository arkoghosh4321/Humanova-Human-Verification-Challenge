/**
 * Microphone level and voice-activity monitor.
 *
 * Privacy: nothing is recorded, stored or transmitted. Every 50 ms the analyser
 * reduces the signal to three numbers (loudness, speech-band share, voice yes/no);
 * only events derived from those leave the browser.
 */

export interface AudioFrame {
  t: number
  /** RMS level in dBFS (0 = full scale, ~−90 = silence). */
  rmsDb: number
  /** Share of energy in the 300–3400 Hz speech band (0–1). */
  speechRatio: number
  /** Adaptive estimate of the room's background level. */
  noiseFloorDb: number
  /** Voice activity: loud enough above the floor and speech-shaped. */
  voice: boolean
}

export type AudioState = 'idle' | 'requesting' | 'live' | 'denied' | 'error'

const TICK_MS = 50
const VOICE_MARGIN_DB = 12
const MIN_VOICE_DB = -55
const MIN_SPEECH_RATIO = 0.45

export class AudioMonitor {
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private timer = 0
  private time = new Float32Array(2048)
  private freq = new Float32Array(1024)
  private floorDb = -60
  private readonly listeners = new Set<(f: AudioFrame) => void>()
  latest: AudioFrame | null = null

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone API unavailable')
    // Raw-ish signal: AGC and noise suppression would hide exactly what we want to measure.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      video: false,
    })
    this.ctx = new AudioContext()
    await this.ctx.resume()
    const src = this.ctx.createMediaStreamSource(this.stream)
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 2048
    this.analyser.smoothingTimeConstant = 0.3
    src.connect(this.analyser)
    this.time = new Float32Array(this.analyser.fftSize)
    this.freq = new Float32Array(this.analyser.frequencyBinCount)
    this.timer = window.setInterval(this.tick, TICK_MS)
  }

  stop() {
    clearInterval(this.timer)
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.stream = null
    this.ctx = null
    this.analyser = null
    this.latest = null
  }

  subscribe(fn: (f: AudioFrame) => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private tick = () => {
    const a = this.analyser
    if (!a || !this.ctx) return
    a.getFloatTimeDomainData(this.time)
    let sum = 0
    for (let i = 0; i < this.time.length; i++) sum += this.time[i] * this.time[i]
    const rmsDb = 20 * Math.log10(Math.sqrt(sum / this.time.length) + 1e-9)

    a.getFloatFrequencyData(this.freq)
    const binHz = this.ctx.sampleRate / a.fftSize
    let total = 0
    let speech = 0
    for (let i = 1; i < this.freq.length; i++) {
      const hz = i * binHz
      if (hz < 80 || hz > 8000) continue
      const p = 10 ** (this.freq[i] / 10)
      total += p
      if (hz >= 300 && hz <= 3400) speech += p
    }
    const speechRatio = total > 0 ? speech / total : 0

    // Floor follows quiet periods quickly and loud periods very slowly.
    if (rmsDb < this.floorDb) this.floorDb = 0.7 * this.floorDb + 0.3 * rmsDb
    else this.floorDb += 0.02

    const voice = rmsDb > Math.max(this.floorDb + VOICE_MARGIN_DB, MIN_VOICE_DB) && speechRatio > MIN_SPEECH_RATIO
    const frame: AudioFrame = { t: performance.now(), rmsDb, speechRatio, noiseFloorDb: this.floorDb, voice }
    this.latest = frame
    this.listeners.forEach((fn) => fn(frame))
  }
}
