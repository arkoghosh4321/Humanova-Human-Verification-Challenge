/** Head orientation in degrees. Positive yaw = subject turns to THEIR left; positive pitch = looking up. */
export interface HeadPose {
  yaw: number
  pitch: number
  roll: number
}

export interface BoundingBox {
  /** Normalised [0,1] coordinates in the raw (un-mirrored) camera frame. */
  x: number
  y: number
  width: number
  height: number
}

export type QualityIssue =
  | 'no_face'
  | 'multiple_faces'
  | 'too_dark'
  | 'too_bright'
  | 'too_far'
  | 'too_close'
  | 'off_center'

export interface QualityReport {
  /** Mean luma of the face region, 0–255 (frame luma when no face). */
  brightness: number
  /** Face width as a fraction of frame width. */
  faceSize: number
  /** Distance of the face centre from frame centre, as a fraction of frame width. */
  centerOffset: number
  issues: QualityIssue[]
  /** 0–1 composite used for display and gating, not a security score. */
  score: number
}

export interface EyeState {
  /** Mean MediaPipe eyeBlink blendshape score, 0–1. */
  blinkScore: number
  /** Eye aspect ratio from landmarks (secondary signal). */
  ear: number
  closed: boolean
}

export interface FrameAnalysis {
  timestamp: number
  /** Everyone visible in the frame, near or far (candidate included). */
  faceCount: number
  /** How many of those faces are small / distant ones found by the crowd scanner. */
  extraFaces: number
  pose: HeadPose | null
  eyes: EyeState | null
  /** True only on the frame where a complete blink (close → open) finished. */
  blinked: boolean
  blinkCount: number
  smile: number | null
  /** jawOpen blendshape, 0–1. */
  mouthOpen: number | null
  /** Horizontal / vertical gaze from eye-look blendshapes, roughly −1…1. */
  gaze: { x: number; y: number } | null
  bbox: BoundingBox | null
  quality: QualityReport
  latencyMs: number
  fps: number
}
