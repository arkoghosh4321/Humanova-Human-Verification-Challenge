import type { FaceLandmarker } from '@mediapipe/tasks-vision'
import { BlinkDetector, eyeAspectRatio } from './eyeAnalysis'
import { blinkScore, gaze, mouthOpen, smileScore, toBlendshapeMap } from './expressionAnalysis'
import { boundingBox } from './geometry'
import { estimateHeadPose, PoseSmoother } from './headPose'
import { drawOverlay, type OverlayOptions } from './overlay'
import { assessQuality, LumaSampler } from './qualityCheck'
import type { FrameAnalysis } from './types'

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

  constructor(video: HTMLVideoElement, canvas: HTMLCanvasElement, landmarker: FaceLandmarker) {
    this.video = video
    this.canvas = canvas
    this.landmarker = landmarker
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
    const faceCount = faces.length
    const primary = faceCount > 0 ? faces[0] : null
    const bbox = primary ? boundingBox(primary) : null

    if (this.frameIndex++ % LUMA_EVERY_N_FRAMES === 0) {
      this.brightness = this.luma.sample(v, faceCount === 1 ? bbox : null)
    }

    let analysis: FrameAnalysis = {
      timestamp: now,
      faceCount,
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

    drawOverlay(this.ctx, faces, this.overlay)
    this.listeners.forEach((fn) => fn(analysis))
  }

  private updateFps(now: number): number {
    const win = this.fpsWindow
    win.push(now)
    while (win.length && now - win[0] > 1000) win.shift()
    return win.length
  }
}
