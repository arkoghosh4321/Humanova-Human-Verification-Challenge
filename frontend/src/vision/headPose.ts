import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { Ema, RAD2DEG, toPx } from './geometry'
import type { HeadPose } from './types'

// Landmark indices on the 478-point MediaPipe mesh.
// "Right"/"left" refer to the SUBJECT, so the subject's right cheek
// appears on the left of the raw (un-mirrored) camera image.
const RIGHT_CHEEK = 234
const LEFT_CHEEK = 454
const FOREHEAD = 10
const CHIN = 152
const RIGHT_EYE_OUTER = 33
const LEFT_EYE_OUTER = 263

/**
 * Estimates head orientation from 3D landmark geometry.
 *
 * yaw   — angle of the cheek-to-cheek axis in the x/z plane. When the subject
 *         turns to their left, their left cheek moves away (z grows) → yaw > 0.
 * pitch — angle of the forehead-to-chin axis in the y/z plane. Looking up pushes
 *         the chin toward the camera (z shrinks) → pitch > 0.
 * roll  — tilt of the line through the outer eye corners.
 *
 * Absolute values carry a per-person offset; challenges therefore compare
 * against a baseline captured at challenge start rather than against zero.
 */
export function estimateHeadPose(lm: NormalizedLandmark[], w: number, h: number): HeadPose {
  const rc = toPx(lm[RIGHT_CHEEK], w, h)
  const lc = toPx(lm[LEFT_CHEEK], w, h)
  const top = toPx(lm[FOREHEAD], w, h)
  const chin = toPx(lm[CHIN], w, h)
  const re = toPx(lm[RIGHT_EYE_OUTER], w, h)
  const le = toPx(lm[LEFT_EYE_OUTER], w, h)

  return {
    yaw: Math.atan2(lc.z - rc.z, lc.x - rc.x) * RAD2DEG,
    pitch: Math.atan2(top.z - chin.z, chin.y - top.y) * RAD2DEG,
    roll: Math.atan2(le.y - re.y, le.x - re.x) * RAD2DEG,
  }
}

/** Light smoothing so gauges don't jitter; challenges still see near-real-time motion. */
export class PoseSmoother {
  private yaw = new Ema(0.45)
  private pitch = new Ema(0.45)
  private roll = new Ema(0.45)
  next(p: HeadPose): HeadPose {
    return { yaw: this.yaw.next(p.yaw), pitch: this.pitch.next(p.pitch), roll: this.roll.next(p.roll) }
  }
  reset() {
    this.yaw.reset()
    this.pitch.reset()
    this.roll.reset()
  }
}
