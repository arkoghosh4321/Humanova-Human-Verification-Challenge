export type CameraErrorCode = 'unsupported' | 'denied' | 'not_found' | 'in_use' | 'unknown'

export class CameraError extends Error {
  readonly code: CameraErrorCode
  constructor(code: CameraErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

const MESSAGES: Record<CameraErrorCode, string> = {
  unsupported: 'This browser does not expose a camera API. Use a recent Chrome, Edge, Firefox or Safari over HTTPS or localhost.',
  denied: 'Camera permission was denied. Allow camera access in the address bar and try again.',
  not_found: 'No camera was found on this device.',
  in_use: 'The camera is in use by another application. Close it and try again.',
  unknown: 'The camera could not be started.',
}

function toCameraError(err: unknown): CameraError {
  const name = err instanceof DOMException ? err.name : ''
  const code: CameraErrorCode =
    name === 'NotAllowedError' || name === 'SecurityError'
      ? 'denied'
      : name === 'NotFoundError' || name === 'OverconstrainedError'
        ? 'not_found'
        : name === 'NotReadableError' || name === 'AbortError'
          ? 'in_use'
          : 'unknown'
  return new CameraError(code, MESSAGES[code])
}

/** Requests the user-facing camera and attaches it to the given video element. Video never leaves the browser. */
export async function startCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraError('unsupported', MESSAGES.unsupported)
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
    })
  } catch (err) {
    throw toCameraError(err)
  }
  video.srcObject = stream
  video.muted = true
  video.playsInline = true
  await video.play()
  return stream
}

export function stopCamera(stream: MediaStream | null, video?: HTMLVideoElement | null) {
  stream?.getTracks().forEach((t) => t.stop())
  if (video) video.srcObject = null
}
