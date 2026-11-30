import * as ort from 'onnxruntime-web/wasm'
// The `onnxruntime-web/wasm` bundle embeds its JS glue, so only the .wasm binary is
// fetched. Importing it with `?url` lets Vite serve it in dev and fingerprint it in
// the build — still self-hosted, and nothing is `import()`ed from /public.
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { clamp } from './geometry'
import type { BoundingBox, FrameAnalysis } from './types'

/**
 * In-browser presentation-attack detection.
 *
 * Model: MiniFASNetV2-SE, INT8-quantised ONNX (facenox/face-antispoof-onnx,
 * Apache-2.0, derived from Minivision's Silent-Face-Anti-Spoofing).
 * Preprocessing mirrors the reference implementation (src/inference/preprocess.py):
 *   square crop of side 1.5 × max(face w, h) centred on the face → 128×128
 *   → RGB, CHW, float32 / 255.  Output logits [real, spoof].
 *
 * Differences from the reference that may affect accuracy (thresholds are
 * therefore uncalibrated for this pipeline):
 *   - face box comes from MediaPipe landmarks, not the reference face detector;
 *   - at frame edges the crop is shifted inward instead of reflect-padded.
 */

export const SPOOF_MODEL_ID = 'minifasnet-v2se-int8'
const MODEL_URL = '/models/anti_spoof.onnx'
const SIZE = 128
const EXPANSION = 1.5
const SAMPLE_INTERVAL_MS = 250
const KEEP_MS = 120_000

ort.env.wasm.wasmPaths = { wasm: ortWasmUrl }
// Multi-threading needs cross-origin isolation; one thread is ample for a 600 KB model at 4 Hz.
ort.env.wasm.numThreads = 1

let pending: Promise<ort.InferenceSession> | null = null

export function loadSpoofModel(): Promise<ort.InferenceSession> {
  if (!pending) {
    pending = ort.InferenceSession.create(MODEL_URL, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }).catch((err) => {
      pending = null
      throw err
    })
  }
  return pending
}

export interface SpoofSample {
  t: number
  /** P(real) = sigmoid(real_logit − spoof_logit) */
  pReal: number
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

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

export class SpoofMonitor {
  private session: ort.InferenceSession | null = null
  private busy = false
  private lastRun = -Infinity
  private samples: SpoofSample[] = []
  private readonly ctx: CanvasRenderingContext2D
  private readonly listeners = new Set<(s: SpoofSample) => void>()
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
    this.session = await loadSpoofModel()
  }

  get ready() {
    return this.session !== null
  }

  subscribe(fn: (s: SpoofSample) => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Called for every vision frame; runs inference at most every SAMPLE_INTERVAL_MS. */
  onFrame = (f: FrameAnalysis) => {
    if (!this.session || this.busy || f.faceCount !== 1 || !f.bbox) return
    if (f.timestamp - this.lastRun < SAMPLE_INTERVAL_MS) return
    // Every frame with exactly one face is scored — including "too far" / "too bright"
    // ones. Field testing showed phone-screen attacks trigger exactly those quality
    // flags, so skipping them let attacks bypass anti-spoofing entirely.
    this.lastRun = f.timestamp
    this.busy = true
    // Crop synchronously so the sample matches this exact frame.
    const input = this.toTensor(f.bbox)
    void this.infer(input, f.timestamp)
      .catch((err) => this.errorListeners.forEach((fn) => fn(err as Error)))
      .finally(() => (this.busy = false))
  }

  /** Inference failures were previously silent; surface them to the event log. */
  private readonly errorListeners = new Set<(e: Error) => void>()
  onError(fn: (e: Error) => void) {
    this.errorListeners.add(fn)
    return () => this.errorListeners.delete(fn)
  }

  /** Number of samples taken at or after `from` — used by the texture scan to wait for enough frames. */
  countSince(from: number): number {
    let n = 0
    for (let i = this.samples.length - 1; i >= 0 && this.samples[i].t >= from; i--) n++
    return n
  }

  private toTensor(box: BoundingBox): ort.Tensor {
    const vw = this.video.videoWidth
    const vh = this.video.videoHeight
    const side = Math.max(box.width * vw, box.height * vh) * EXPANSION
    let sx = (box.x + box.width / 2) * vw - side / 2
    let sy = (box.y + box.height / 2) * vh - side / 2
    if (side <= vw) sx = clamp(sx, 0, vw - side)
    if (side <= vh) sy = clamp(sy, 0, vh - side)

    const ctx = this.ctx
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, SIZE, SIZE)
    ctx.drawImage(this.video, sx, sy, side, side, 0, 0, SIZE, SIZE)
    const px = ctx.getImageData(0, 0, SIZE, SIZE).data

    const n = SIZE * SIZE
    const chw = new Float32Array(3 * n)
    for (let i = 0; i < n; i++) {
      chw[i] = px[i * 4] / 255
      chw[n + i] = px[i * 4 + 1] / 255
      chw[2 * n + i] = px[i * 4 + 2] / 255
    }
    return new ort.Tensor('float32', chw, [1, 3, SIZE, SIZE])
  }

  private async infer(input: ort.Tensor, t: number) {
    const t0 = performance.now()
    const out = await this.session!.run({ input })
    const [real, spoof] = out.output.data as Float32Array
    const logitDiff = real - spoof
    const sample: SpoofSample = { t, pReal: sigmoid(logitDiff), logitDiff, inferenceMs: performance.now() - t0 }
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
