import { clamp } from './geometry'
import type { BoundingBox, QualityIssue, QualityReport } from './types'

export const QUALITY_LIMITS = {
  minLuma: 55,
  maxLuma: 215,
  minFaceWidth: 0.16,
  maxFaceWidth: 0.62,
  maxCenterOffset: 0.22,
} as const

/** Samples mean luminance on a tiny offscreen canvas — cheap enough to run every few frames. */
export class LumaSampler {
  private ctx: CanvasRenderingContext2D
  private readonly size = 24

  constructor() {
    const c = document.createElement('canvas')
    c.width = c.height = this.size
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('2D canvas unavailable')
    this.ctx = ctx
  }

  sample(video: HTMLVideoElement, box: BoundingBox | null): number {
    const vw = video.videoWidth
    const vh = video.videoHeight
    if (!vw || !vh) return 0
    const sx = box ? clamp(box.x, 0, 1) * vw : 0
    const sy = box ? clamp(box.y, 0, 1) * vh : 0
    const sw = box ? Math.max(1, clamp(box.width, 0, 1) * vw) : vw
    const sh = box ? Math.max(1, clamp(box.height, 0, 1) * vh) : vh
    this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, this.size, this.size)
    const data = this.ctx.getImageData(0, 0, this.size, this.size).data
    let sum = 0
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    }
    return sum / (data.length / 4)
  }
}

export function assessQuality(faceCount: number, box: BoundingBox | null, brightness: number): QualityReport {
  const issues: QualityIssue[] = []
  const L = QUALITY_LIMITS

  if (faceCount === 0) issues.push('no_face')
  if (faceCount > 1) issues.push('multiple_faces')
  if (brightness < L.minLuma) issues.push('too_dark')
  if (brightness > L.maxLuma) issues.push('too_bright')

  const faceSize = box?.width ?? 0
  const cx = box ? box.x + box.width / 2 : 0.5
  const cy = box ? box.y + box.height / 2 : 0.5
  const centerOffset = box ? Math.hypot(cx - 0.5, cy - 0.5) : 0

  if (box) {
    if (faceSize < L.minFaceWidth) issues.push('too_far')
    if (faceSize > L.maxFaceWidth) issues.push('too_close')
    if (centerOffset > L.maxCenterOffset) issues.push('off_center')
  }

  // Composite: each factor scored 0–1 with soft falloff outside its band.
  const light = brightness < L.minLuma ? brightness / L.minLuma : brightness > L.maxLuma ? clamp((255 - brightness) / (255 - L.maxLuma), 0, 1) : 1
  const size = !box ? 0 : faceSize < L.minFaceWidth ? faceSize / L.minFaceWidth : faceSize > L.maxFaceWidth ? clamp(1 - (faceSize - L.maxFaceWidth) / 0.3, 0, 1) : 1
  const center = !box ? 0 : clamp(1 - Math.max(0, centerOffset - L.maxCenterOffset * 0.5) / L.maxCenterOffset, 0, 1)
  const presence = faceCount === 1 ? 1 : 0
  const score = presence * (0.4 * light + 0.35 * size + 0.25 * center)

  return { brightness, faceSize, centerOffset, issues, score }
}

export const ISSUE_COPY: Record<QualityIssue, string> = {
  no_face: 'No face in view — centre yourself in the frame',
  multiple_faces: 'More than one face detected — verification paused',
  too_dark: 'Lighting is too low — face a light source',
  too_bright: 'Image is overexposed — reduce direct light',
  too_far: 'Move closer to the camera',
  too_close: 'Move slightly back from the camera',
  off_center: 'Centre your face in the frame',
}
