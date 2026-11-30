import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { dist2, toPx } from './geometry'

// Six-point eye contours [outer, top1, top2, inner, bottom2, bottom1] (Soukupová & Čech EAR layout).
const RIGHT_EYE = [33, 160, 158, 133, 153, 144] as const
const LEFT_EYE = [362, 385, 387, 263, 373, 380] as const

function ear(lm: NormalizedLandmark[], idx: readonly number[], w: number, h: number): number {
  const [p1, p2, p3, p4, p5, p6] = idx.map((i) => toPx(lm[i], w, h))
  const horizontal = dist2(p1, p4)
  if (horizontal === 0) return 0
  return (dist2(p2, p6) + dist2(p3, p5)) / (2 * horizontal)
}

/** Mean eye aspect ratio of both eyes. Open eyes ≈ 0.25–0.35, closed < 0.15. */
export function eyeAspectRatio(lm: NormalizedLandmark[], w: number, h: number): number {
  return (ear(lm, RIGHT_EYE, w, h) + ear(lm, LEFT_EYE, w, h)) / 2
}

/**
 * Hysteresis blink detector over the eyeBlink blendshape score.
 * A blink counts only if the eye closes and re-opens within a human-plausible
 * window, so a held-closed eye or a single noisy frame is not a blink.
 */
export class BlinkDetector {
  static readonly CLOSE_AT = 0.5
  static readonly OPEN_AT = 0.3
  static readonly MIN_MS = 40
  static readonly MAX_MS = 700

  private closed = false
  private closedAt = 0
  count = 0

  update(score: number, t: number): { closed: boolean; blinked: boolean } {
    let blinked = false
    if (!this.closed && score >= BlinkDetector.CLOSE_AT) {
      this.closed = true
      this.closedAt = t
    } else if (this.closed && score <= BlinkDetector.OPEN_AT) {
      this.closed = false
      const d = t - this.closedAt
      if (d >= BlinkDetector.MIN_MS && d <= BlinkDetector.MAX_MS) {
        this.count++
        blinked = true
      }
    }
    return { closed: this.closed, blinked }
  }

  reset() {
    this.closed = false
    this.count = 0
  }
}
