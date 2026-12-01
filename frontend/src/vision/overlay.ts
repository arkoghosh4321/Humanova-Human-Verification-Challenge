import { FaceLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'
import { boundingBox } from './geometry'
import type { BoundingBox } from './types'

type Connection = { start: number; end: number }

const C = {
  mesh: 'rgba(236, 233, 226, 0.06)',
  contour: 'rgba(236, 233, 226, 0.55)',
  feature: '#ff6a2b',
  alien: '#ff4d5e',
}

function strokeConnections(
  ctx: CanvasRenderingContext2D,
  lm: NormalizedLandmark[],
  conns: Connection[],
  w: number,
  h: number,
  style: string,
  width: number,
) {
  ctx.beginPath()
  for (const { start, end } of conns) {
    const a = lm[start]
    const b = lm[end]
    if (!a || !b) continue
    ctx.moveTo(a.x * w, a.y * h)
    ctx.lineTo(b.x * w, b.y * h)
  }
  ctx.strokeStyle = style
  ctx.lineWidth = width
  ctx.stroke()
}

function brackets(ctx: CanvasRenderingContext2D, lm: NormalizedLandmark[], w: number, h: number, color: string) {
  const b = boundingBox(lm)
  const pad = 0.04
  const x = (b.x - pad) * w
  const y = (b.y - pad * 1.4) * h
  const bw = (b.width + pad * 2) * w
  const bh = (b.height + pad * 2.8) * h
  const k = Math.min(bw, bh) * 0.14
  ctx.beginPath()
  // four L-shaped corners
  ctx.moveTo(x, y + k); ctx.lineTo(x, y); ctx.lineTo(x + k, y)
  ctx.moveTo(x + bw - k, y); ctx.lineTo(x + bw, y); ctx.lineTo(x + bw, y + k)
  ctx.moveTo(x + bw, y + bh - k); ctx.lineTo(x + bw, y + bh); ctx.lineTo(x + bw - k, y + bh)
  ctx.moveTo(x + k, y + bh); ctx.lineTo(x, y + bh); ctx.lineTo(x, y + bh - k)
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(2, w / 480)
  ctx.stroke()
}

export interface OverlayOptions {
  showMesh: boolean
}

/** Draws every detected face. The first face is the subject; any other face is flagged in red. */
export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  faces: NormalizedLandmark[][],
  opts: OverlayOptions,
  extra: BoundingBox[] = [],
) {
  const { width: w, height: h } = ctx.canvas
  ctx.clearRect(0, 0, w, h)
  const lw = Math.max(1, w / 900)

  // Small / distant faces found by the crowd scanner: a plain red box each.
  ctx.strokeStyle = C.alien
  ctx.lineWidth = Math.max(2, w / 480)
  for (const b of extra) ctx.strokeRect(b.x * w, b.y * h, b.width * w, b.height * h)

  faces.forEach((lm, i) => {
    const primary = i === 0 && faces.length === 1 && extra.length === 0
    const accent = primary ? C.feature : C.alien
    if (opts.showMesh) strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_TESSELATION, w, h, C.mesh, lw)
    strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, w, h, C.contour, lw * 1.2)
    strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW, w, h, C.contour, lw * 1.2)
    strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW, w, h, C.contour, lw * 1.2)
    strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_LIPS, w, h, C.contour, lw * 1.2)
    strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, w, h, accent, lw * 1.4)
    strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, w, h, accent, lw * 1.4)
    strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS, w, h, accent, lw * 1.4)
    strokeConnections(ctx, lm, FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS, w, h, accent, lw * 1.4)
    brackets(ctx, lm, w, h, accent)
  })
}
