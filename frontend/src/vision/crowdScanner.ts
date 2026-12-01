import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision'
import type { BoundingBox } from './types'

/**
 * Finds EVERY face in the frame, including small distant ones.
 *
 * The landmarker is accurate but only sees reasonably large faces. BlazeFace (the
 * detector used here) shrinks its input to 128×128, so a face that is a few percent
 * of a 1280-px frame is only a few pixels after shrinking — invisible. We therefore
 * also scan overlapping *crops* of the frame: inside a crop the same face is
 * several times larger relative to the detector's input.
 *
 * Work is spread over several animation ticks (one "slice" per tick) so the main
 * thread is never blocked for long. Each slice's result stays valid for a short
 * time, and the union of all valid slices is the current crowd.
 */

const WASM_BASE = '/mediapipe'
const MODEL_PATH = '/models/blaze_face_short_range.tflite'

/** A face found by the detector, normalised to the full frame. */
export interface FoundFace extends BoundingBox {
  score: number
}

const TILE = 0.45 // each crop is 45 % of the frame in each direction
const OFFSETS = [0, 0.275, 0.55] // 3 × 3 grid, neighbouring crops overlap by ~17 %
const FULL_FRAME_MIN_SCORE = 0.5
const TILE_MIN_SCORE = 0.6 // crops are noisier (cut-off faces), so be stricter
const MIN_FACE_WIDTH = 0.02 // ignore specks narrower than 2 % of the frame
const SLICE_TTL_MS = 1500
export const SCAN_TICK_MS = 150

type Slice = { name: string; tiles: Array<{ x: number; y: number }> }
const SLICES: Slice[] = [
  { name: 'full', tiles: [] },
  ...OFFSETS.map((y, r) => ({
    name: `row${r}`,
    tiles: OFFSETS.map((x) => ({ x, y })),
  })),
]

function iou(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.width, b.x + b.width)
  const y2 = Math.min(a.y + a.height, b.y + b.height)
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const union = a.width * a.height + b.width * b.height - inter
  return union > 0 ? inter / union : 0
}

/** Greedy non-maximum suppression: overlapping boxes are the same face seen twice. */
export function mergeFaces(faces: FoundFace[], overlap = 0.3): FoundFace[] {
  const sorted = [...faces].sort((a, b) => b.score - a.score)
  const kept: FoundFace[] = []
  for (const f of sorted) {
    if (!kept.some((k) => iou(k, f) > overlap || contains(k, f) || contains(f, k))) kept.push(f)
  }
  return kept
}

function contains(outer: BoundingBox, inner: BoundingBox): boolean {
  const cx = inner.x + inner.width / 2
  const cy = inner.y + inner.height / 2
  return cx > outer.x && cx < outer.x + outer.width && cy > outer.y && cy < outer.y + outer.height
}

/**
 * Faces from `detected` that are NOT one of `known` (the landmarker's faces).
 * A detection counts as the same face when its centre sits inside a known face box
 * (or the boxes overlap enough).
 */
export function extraFaces(detected: FoundFace[], known: BoundingBox[]): FoundFace[] {
  return detected.filter((d) => !known.some((k) => iou(k, d) > 0.2 || contains(k, d) || contains(d, k)))
}

export class CrowdScanner {
  private readonly detector: FaceDetector
  private readonly tile: HTMLCanvasElement
  private readonly tileCtx: CanvasRenderingContext2D
  private sliceIdx = 0
  private lastTick = 0
  private readonly bySlice = new Map<string, { at: number; faces: FoundFace[] }>()

  private constructor(detector: FaceDetector) {
    this.detector = detector
    this.tile = document.createElement('canvas')
    const ctx = this.tile.getContext('2d', { willReadFrequently: false })
    if (!ctx) throw new Error('2D canvas unavailable')
    this.tileCtx = ctx
  }

  /** CPU delegate: the model is tiny, and it avoids a second WebGL context beside the landmarker. */
  static async load(): Promise<CrowdScanner> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE)
    const detector = await FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'CPU' },
      runningMode: 'IMAGE',
      minDetectionConfidence: FULL_FRAME_MIN_SCORE,
    })
    return new CrowdScanner(detector)
  }

  /** Call every frame; does real work at most once per SCAN_TICK_MS. Returns the current crowd. */
  update(video: HTMLVideoElement, now: number): FoundFace[] {
    if (now - this.lastTick >= SCAN_TICK_MS && video.videoWidth > 0) {
      this.lastTick = now
      const slice = SLICES[this.sliceIdx]
      this.sliceIdx = (this.sliceIdx + 1) % SLICES.length
      try {
        this.bySlice.set(slice.name, { at: now, faces: this.scanSlice(video, slice) })
      } catch {
        // A failed scan must never break the main vision loop; the previous result simply ages out.
      }
    }
    return this.current(now)
  }

  reset() {
    this.bySlice.clear()
    this.sliceIdx = 0
  }

  close() {
    this.detector.close()
  }

  private current(now: number): FoundFace[] {
    const all: FoundFace[] = []
    for (const [name, s] of this.bySlice) {
      if (now - s.at > SLICE_TTL_MS) this.bySlice.delete(name)
      else all.push(...s.faces)
    }
    return mergeFaces(all)
  }

  private scanSlice(video: HTMLVideoElement, slice: Slice): FoundFace[] {
    const vw = video.videoWidth
    const vh = video.videoHeight
    const out: FoundFace[] = []

    if (slice.tiles.length === 0) {
      for (const d of this.detector.detect(video).detections) {
        const f = this.toFace(d, 0, 0, vw, vh, FULL_FRAME_MIN_SCORE)
        if (f) out.push(f)
      }
      return out
    }

    const tw = Math.round(vw * TILE)
    const th = Math.round(vh * TILE)
    if (this.tile.width !== tw || this.tile.height !== th) {
      this.tile.width = tw
      this.tile.height = th
    }
    for (const t of slice.tiles) {
      const sx = Math.round(t.x * vw)
      const sy = Math.round(t.y * vh)
      this.tileCtx.drawImage(video, sx, sy, tw, th, 0, 0, tw, th)
      for (const d of this.detector.detect(this.tile).detections) {
        const f = this.toFace(d, sx, sy, vw, vh, TILE_MIN_SCORE)
        if (f) out.push(f)
      }
    }
    return out
  }

  /** Converts a detection (pixels inside the input image) to full-frame normalised coordinates. */
  private toFace(
    d: { boundingBox?: { originX: number; originY: number; width: number; height: number }; categories: Array<{ score: number }> },
    offX: number,
    offY: number,
    vw: number,
    vh: number,
    minScore: number,
  ): FoundFace | null {
    const b = d.boundingBox
    const score = d.categories[0]?.score ?? 0
    if (!b || score < minScore) return null
    const face: FoundFace = {
      x: (offX + b.originX) / vw,
      y: (offY + b.originY) / vh,
      width: b.width / vw,
      height: b.height / vh,
      score,
    }
    return face.width < MIN_FACE_WIDTH ? null : face
  }
}
