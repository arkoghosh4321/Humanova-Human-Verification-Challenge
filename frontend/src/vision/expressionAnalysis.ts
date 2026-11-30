import type { Classifications } from '@mediapipe/tasks-vision'

export type Blendshapes = Map<string, number>

export function toBlendshapeMap(c: Classifications | undefined): Blendshapes {
  const map: Blendshapes = new Map()
  c?.categories.forEach((cat) => map.set(cat.categoryName, cat.score))
  return map
}

const get = (b: Blendshapes, k: string) => b.get(k) ?? 0

export function blinkScore(b: Blendshapes): number {
  return (get(b, 'eyeBlinkLeft') + get(b, 'eyeBlinkRight')) / 2
}

/** Mouth openness from the jawOpen blendshape — used to tell the candidate's speech from another voice. */
export function mouthOpen(b: Blendshapes): number {
  return get(b, 'jawOpen')
}

export function smileScore(b: Blendshapes): number {
  return (get(b, 'mouthSmileLeft') + get(b, 'mouthSmileRight')) / 2
}

/**
 * Gaze from eye-look blendshapes. x > 0 means both eyes rotate toward one side
 * consistently. The left/right naming in MediaPipe's blendshapes is not
 * guaranteed to match ARKit's, so consumers should treat the sign of x as
 * device-relative and rely on correlation magnitude, not direction.
 */
export function gaze(b: Blendshapes): { x: number; y: number } {
  const x =
    (get(b, 'eyeLookOutLeft') - get(b, 'eyeLookInLeft') + get(b, 'eyeLookInRight') - get(b, 'eyeLookOutRight')) / 2
  const y =
    (get(b, 'eyeLookUpLeft') + get(b, 'eyeLookUpRight') - get(b, 'eyeLookDownLeft') - get(b, 'eyeLookDownRight')) / 2
  return { x, y }
}
