import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import type { BoundingBox } from './types'

export interface Point3 {
  x: number
  y: number
  z: number
}

/** Converts a normalised landmark to pixel space. z shares x's scale per MediaPipe docs. */
export function toPx(lm: NormalizedLandmark, w: number, h: number): Point3 {
  return { x: lm.x * w, y: lm.y * h, z: lm.z * w }
}

export function dist2(a: Point3, b: Point3): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export const RAD2DEG = 180 / Math.PI

export function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

export function boundingBox(landmarks: NormalizedLandmark[]): BoundingBox {
  let minX = 1, minY = 1, maxX = 0, maxY = 0
  for (const p of landmarks) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** Exponential moving average helper for jittery per-frame signals. */
export class Ema {
  private value: number | null = null
  private readonly alpha: number
  constructor(alpha: number) {
    this.alpha = alpha
  }
  next(v: number): number {
    this.value = this.value === null ? v : this.value + this.alpha * (v - this.value)
    return this.value
  }
  reset() {
    this.value = null
  }
}
