import type { FaceLandmarker } from '@mediapipe/tasks-vision'
import { BlinkDetector, eyeAspectRatio } from './eyeAnalysis'
import { blinkScore, gaze, mouthOpen, smileScore, toBlendshapeMap } from './expressionAnalysis'
import { boundingBox } from './geometry'
import { estimateHeadPose, PoseSmoother } from './headPose'
import { drawOverlay, type OverlayOptions } from './overlay'
import { assessQuality, LumaSampler } from './qualityCheck'
import { type CrowdScanner, extraFaces } from './crowdScanner'
import type { BoundingBox, FrameAnalysis } from './types'

/** Grows a box by `by` of its size on every side (tolerates the two models disagreeing on a face's extent). */
function padBox(b: BoundingBox, by: number): BoundingBox {
  return { x: b.x - b.width * by, y: b.y - b.height * by, width: b.width * (1 + 2 * by), height: b.height * (1 + 2 * by) }
}

export type FrameListener = (frame: FrameAnalysis) => void

const LUMA_EVERY_N_FRAMES = 6

/**
 * Per-frame perception loop. Runs entirely in the browser:
 * video frame → landmarks + blendshapes → compact FrameAnalysis.
 * Only these compact summaries are ever meant to leave the device.
 */
export class VisionEngine {
  private running = false
  private raf = 0
  private lastVideoTime = -1
  private frameIndex = 0
  private brightness = 0
  private fpsWindow: number[] = []
  private readonly listeners = new Set<FrameListener>()
  private readonly blink = new BlinkDetector()
  private readonly pose = new PoseSmoother()
  private readonly luma = new LumaSampler()
  private readonly ctx: CanvasRenderingContext2D

  overlay: OverlayOptions = { showMesh: true }

  private readonly video: HTMLVideoElement
  private readonly canvas: HTMLCanvasElement
  private readonly landmarker: FaceLandmarker

  /** Optional: finds small / distant faces the landmarker misses. Without it, only the landmarker counts. */
  private scanner: CrowdScanner | null

  constructor(video: HTMLVideoElement, canvas: HTMLCanvasElement, landmarker: FaceLandmarker, scanner: CrowdScanner | null = null) {
    this.video = video
    this.canvas = canvas
    this.landmarker = landmarker
    this.scanner = scanner
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('2D canvas unavailable')
    this.ctx = ctx
  }

  subscribe(fn: FrameListener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  get blinkCount() {
    return this.blink.count
  }

  resetCounters() {
    this.blink.reset()
  }

  start() {
    if (this.running) return
    this.running = true
    this.raf = requestAnimationFrame(this.tick)
  }

  stop() {
    this.running = false
    cancelAnimationFrame(this.raf)
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    this.pose.reset()
    this.scanner?.reset()
  }

  private tick = () => {
    if (!this.running) return
    const v = this.video
    if (v.readyState >= 2 && v.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = v.currentTime
      this.process(performance.now())
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  private process(now: number) {
    const v = this.video
    const w = v.videoWidth
    const h = v.videoHeight
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }

    const t0 = performance.now()
    const result = this.landmarker.detectForVideo(v, now)
    const latencyMs = performance.now() - t0

    const faces = result.faceLandmarks ?? []
    const primary = faces.length > 0 ? faces[0] : null
    const bbox = primary ? boundingBox(primary) : null

    // Crowd scan: anyone the landmarker did not already report (small, distant, partly hidden).
    // The rule is "exactly one face anywhere in view", so these all count.
    let extra: BoundingBox[] = []
    if (this.scanner) {
      const known = faces.map((f) => padBox(boundingBox(f), 0.15))
      extra = extraFaces(this.scanner.update(v, now), known)
      // The detector alone seeing one face while the landmarker sees none is not a "single face":
      // we have no landmarks to judge it by. Two or more is still clearly a crowd.
      if (faces.length === 0 && extra.length < 2) extra = []
    }
    const faceCount = faces.length + extra.length

    if (this.frameIndex++ % LUMA_EVERY_N_FRAMES === 0) {
      this.brightness = this.luma.sample(v, faceCount === 1 ? bbox : null)
    }

    let analysis: FrameAnalysis = {
      timestamp: now,
      faceCount,
      extraFaces: extra.length,
      pose: null,
      eyes: null,
      blinked: false,
      blinkCount: this.blink.count,
      smile: null,
      mouthOpen: null,
      gaze: null,
      bbox,
      quality: assessQuality(faceCount, bbox, this.brightness),
      latencyMs,
      fps: this.updateFps(now),
    }

    if (primary) {
      const shapes = toBlendshapeMap(result.faceBlendshapes?.[0])
      const bScore = blinkScore(shapes)
      const blinkState = this.blink.update(bScore, now)
      analysis = {
        ...analysis,
        pose: this.pose.next(estimateHeadPose(primary, w, h)),
        eyes: { blinkScore: bScore, ear: eyeAspectRatio(primary, w, h), closed: blinkState.closed },
        blinked: blinkState.blinked,
        blinkCount: this.blink.count,
        smile: smileScore(shapes),
        mouthOpen: mouthOpen(shapes),
        gaze: gaze(shapes),
      }
    } else {
      this.pose.reset()
    }

    drawOverlay(this.ctx, faces, this.overlay, extra)
    this.listeners.forEach((fn) => fn(analysis))
  }

  private updateFps(now: number): number {
    const win = this.fpsWindow
    win.push(now)
    while (win.length && now - win[0] > 1000) win.shift()
    return win.length
  }
}
