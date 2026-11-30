import * as ort from 'onnxruntime-web/wasm'
// The `onnxruntime-web/wasm` bundle embeds its JS glue, so only the .wasm binary is
// fetched. Importing it with `?url` lets Vite serve it in dev and fingerprint it in
// the build — still self-hosted, and nothing is `import()`ed from /public.
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import type { BoundingBox, FrameAnalysis } from './types'

/**
 * In-browser presentation-attack detection.
 *
 * Models: MiniFASNet V2 (crop 2.7× face) + V1SE (crop 4.0× face) from Minivision's
 * Silent-Face-Anti-Spoofing (Apache-2.0), used as an ensemble like the original project.
 * Preprocessing follows the reference (yakhyo/uniface, uniface/spoofing/minifasnet.py):
 *   crop = face box scaled around its centre (scale reduced if it would exceed the
 *   frame, then clipped), resized to 80×80, BGR channel order, raw 0–255 floats, CHW.
 *   Output: 3 logits → softmax; class 1 = real. Ensemble P(real) = mean of both models.
 *
 * Chosen after field testing (2026-12-01): on the project webcam the previous model
 * scored genuine faces 0.09–0.75, this pair 0.94–1.00 on the same clips.
 * Still uncalibrated against recorded attacks — the policy keeps it advisory.
 *
 * Remaining difference from the reference: the face box comes from MediaPipe
 * landmarks rather than the reference face detector.
 */

export const SPOOF_MODEL_ID = 'minifasnet-v2-v1se-ensemble'
const MODELS = [
  { url: '/models/minifasnet_v2.onnx', scale: 2.7 },
  { url: '/models/minifasnet_v1se.onnx', scale: 4.0 },
] as const
const SIZE = 80
const SAMPLE_INTERVAL_MS = 250
const KEEP_MS = 120_000

ort.env.wasm.wasmPaths = { wasm: ortWasmUrl }
// Multi-threading needs cross-origin isolation; one thread is ample for two 1.7 MB models at 4 Hz.
ort.env.wasm.numThreads = 1

let pending: Promise<ort.InferenceSession[]> | null = null

export function loadSpoofModel(): Promise<ort.InferenceSession[]> {
  if (!pending) {
    pending = Promise.all(
      MODELS.map((m) => ort.InferenceSession.create(m.url, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })),
    ).catch((err) => {
      pending = null
      throw err
    })
  }
  return pending
}

export interface SpoofSample {
  t: number
  /** Ensemble P(real), 0–1 */
  pReal: number
  /** log-odds of pReal (kept for the evidence summary's median) */
  logitDiff: number
  inferenceMs: number
}

export interface SpoofSummary {
  model: string
  frames: number
  meanReal: number
  minReal: number
  /** Fraction of frames with P(real) < 0.5 */
  attackRatio: number
  medianLogitDiff: number
}

function softmaxReal(logits: Float32Array): number {
  const m = Math.max(logits[0], logits[1], logits[2])
  const e = [Math.exp(logits[0] - m), Math.exp(logits[1] - m), Math.exp(logits[2] - m)]
  return e[1] / (e[0] + e[1] + e[2])
}

export class SpoofMonitor {
  private sessions: ort.InferenceSession[] | null = null
  private busy = false
  private lastRun = -Infinity
  private samples: SpoofSample[] = []
  private readonly ctx: CanvasRenderingContext2D
  private readonly listeners = new Set<(s: SpoofSample) => void>()
  private readonly errorListeners = new Set<(e: Error) => void>()
  private readonly video: HTMLVideoElement

  constructor(video: HTMLVideoElement) {
    this.video = video
    const c = document.createElement('canvas')
    c.width = c.height = SIZE
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('2D canvas unavailable')
    this.ctx = ctx
  }

  async load() {
    this.sessions = await loadSpoofModel()
  }

  get ready() {
    return this.sessions !== null
  }

  subscribe(fn: (s: SpoofSample) => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Inference failures are reported here so they reach the event log. */
  onError(fn: (e: Error) => void) {
    this.errorListeners.add(fn)
    return () => this.errorListeners.delete(fn)
  }

  /** Called for every vision frame; runs inference at most every SAMPLE_INTERVAL_MS. */
  onFrame = (f: FrameAnalysis) => {
    if (!this.sessions || this.busy || f.faceCount !== 1 || !f.bbox) return
    if (f.timestamp - this.lastRun < SAMPLE_INTERVAL_MS) return
    // Every frame with exactly one face is scored — including "too far" / "too bright"
    // ones. Field testing showed phone-screen attacks trigger exactly those quality
    // flags, so skipping them let attacks bypass anti-spoofing entirely.
    this.lastRun = f.timestamp
    this.busy = true
    // Crop synchronously so both models see this exact frame.
    const inputs = MODELS.map((m) => this.toTensor(f.bbox!, m.scale))
    void this.infer(inputs, f.timestamp)
      .catch((err) => this.errorListeners.forEach((fn) => fn(err as Error)))
      .finally(() => (this.busy = false))
  }

  /** Number of samples taken at or after `from` — used by the texture scan to wait for enough frames. */
  countSince(from: number): number {
    let n = 0
    for (let i = this.samples.length - 1; i >= 0 && this.samples[i].t >= from; i--) n++
    return n
  }

  /** Reference crop: box scaled around its centre, scale capped to fit, then clipped to the frame. */
  private toTensor(box: BoundingBox, wanted: number): ort.Tensor {
    const W = this.video.videoWidth
    const H = this.video.videoHeight
    const bw = box.width * W
    const bh = box.height * H
    const scale = Math.min((H - 1) / bh, (W - 1) / bw, wanted)
    const cx = (box.x + box.width / 2) * W
    const cy = (box.y + box.height / 2) * H
    const x1 = Math.max(0, Math.floor(cx - (bw * scale) / 2))
    const y1 = Math.max(0, Math.floor(cy - (bh * scale) / 2))
    const x2 = Math.min(W - 1, Math.floor(cx + (bw * scale) / 2))
    const y2 = Math.min(H - 1, Math.floor(cy + (bh * scale) / 2))

    const ctx = this.ctx
    ctx.drawImage(this.video, x1, y1, x2 - x1 + 1, y2 - y1 + 1, 0, 0, SIZE, SIZE)
    const px = ctx.getImageData(0, 0, SIZE, SIZE).data

    // BGR, raw 0–255, CHW — exactly what the models were trained on.
    const n = SIZE * SIZE
    const chw = new Float32Array(3 * n)
    for (let i = 0; i < n; i++) {
      chw[i] = px[i * 4 + 2]
      chw[n + i] = px[i * 4 + 1]
      chw[2 * n + i] = px[i * 4]
    }
    return new ort.Tensor('float32', chw, [1, 3, SIZE, SIZE])
  }

  private async infer(inputs: ort.Tensor[], t: number) {
    const t0 = performance.now()
    let sum = 0
    for (let i = 0; i < inputs.length; i++) {
      const s = this.sessions![i]
      const out = await s.run({ [s.inputNames[0]]: inputs[i] })
      sum += softmaxReal(out[s.outputNames[0]].data as Float32Array)
    }
    const pReal = Math.min(1 - 1e-6, Math.max(1e-6, sum / inputs.length))
    const sample: SpoofSample = { t, pReal, logitDiff: Math.log(pReal / (1 - pReal)), inferenceMs: performance.now() - t0 }
    this.samples.push(sample)
    while (this.samples.length && t - this.samples[0].t > KEEP_MS) this.samples.shift()
    this.listeners.forEach((fn) => fn(sample))
  }

  /** Aggregate of samples taken inside [from, to] (performance.now() timestamps). */
  summary(from: number, to: number): SpoofSummary | null {
    const s = this.samples.filter((x) => x.t >= from && x.t <= to)
    if (!s.length) return null
    const diffs = s.map((x) => x.logitDiff).sort((a, b) => a - b)
    const mid = diffs.length >> 1
    return {
      model: SPOOF_MODEL_ID,
      frames: s.length,
      meanReal: s.reduce((a, x) => a + x.pReal, 0) / s.length,
      minReal: Math.min(...s.map((x) => x.pReal)),
      attackRatio: s.filter((x) => x.pReal < 0.5).length / s.length,
      medianLogitDiff: diffs.length % 2 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2,
    }
  }
}
