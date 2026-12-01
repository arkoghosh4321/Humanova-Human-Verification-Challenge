import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

export type Delegate = 'GPU' | 'CPU'

export interface LoadedLandmarker {
  landmarker: FaceLandmarker
  delegate: Delegate
}

// WASM runtime and model are self-hosted from /public, so no third-party
// request is made at runtime.
const WASM_BASE = '/mediapipe'
const MODEL_PATH = '/models/face_landmarker.task'

let pending: Promise<LoadedLandmarker> | null = null

async function create(): Promise<LoadedLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_BASE)
  const build = (delegate: Delegate) =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate },
      runningMode: 'VIDEO',
      // Many, not one or two: every extra face in the room must be seen and counted.
      numFaces: 6,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: false,
      minFaceDetectionConfidence: 0.4,
      minFacePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    })

  try {
    return { landmarker: await build('GPU'), delegate: 'GPU' }
  } catch {
    // WebGL unavailable or blocked — fall back to WASM CPU inference.
    return { landmarker: await build('CPU'), delegate: 'CPU' }
  }
}

/** Loads the landmarker once and shares it across mounts. */
export function loadFaceLandmarker(): Promise<LoadedLandmarker> {
  if (!pending) {
    pending = create().catch((err) => {
      pending = null
      throw err
    })
  }
  return pending
}
