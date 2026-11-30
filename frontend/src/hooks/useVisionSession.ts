import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { ChallengeRunner } from '../challenges/challengeRunner'
import { useVerification } from '../store/verificationStore'
import { CameraError, startCamera, stopCamera } from '../vision/camera'
import { loadFaceLandmarker } from '../vision/faceLandmarker'
import { VisionEngine } from '../vision/visionEngine'

const UI_UPDATE_MS = 90

/** Owns camera → model → engine → runner lifecycle for the console page. */
export function useVisionSession(videoRef: RefObject<HTMLVideoElement | null>, canvasRef: RefObject<HTMLCanvasElement | null>) {
  const streamRef = useRef<MediaStream | null>(null)
  const engineRef = useRef<VisionEngine | null>(null)
  const runnerRef = useRef<ChallengeRunner | null>(null)
  const showMesh = useVerification((s) => s.showMesh)

  const stop = useCallback(() => {
    runnerRef.current?.cancel()
    runnerRef.current = null
    engineRef.current?.stop()
    engineRef.current = null
    stopCamera(streamRef.current, videoRef.current)
    streamRef.current = null
    const s = useVerification.getState()
    s.setCamera('idle')
    s.resetRun()
  }, [videoRef])

  const start = useCallback(async () => {
    const video = videoRef.current
    const canvas = canvasRef.current
    const s = useVerification.getState()
    if (!video || !canvas || engineRef.current) return

    s.setCamera('requesting')
    s.setModel('loading')
    s.log('info', 'session', 'Requesting camera permission')

    try {
      // Load the model in parallel with the permission prompt.
      const [stream, loaded] = await Promise.all([startCamera(video), loadFaceLandmarker()])
      streamRef.current = stream
      const track = stream.getVideoTracks()[0]?.getSettings()
      s.setCamera('live')
      s.setModel('ready', loaded.delegate)
      s.log('pass', 'vision', `Camera live · ${track?.width ?? '?'}×${track?.height ?? '?'} · face model on ${loaded.delegate}`)

      const engine = new VisionEngine(video, canvas, loaded.landmarker)
      engine.overlay.showMesh = useVerification.getState().showMesh
      engineRef.current = engine
      runnerRef.current = new ChallengeRunner(engine)

      let lastPush = 0
      let lastCount = -1
      engine.subscribe((f) => {
        const st = useVerification.getState()
        if (f.faceCount !== lastCount) {
          if (f.faceCount === 0) st.log('warn', 'vision', 'No face detected')
          else if (f.faceCount === 1) st.log('info', 'vision', 'Single face locked')
          else st.log('fail', 'vision', `${f.faceCount} faces detected — verification must pause`)
          lastCount = f.faceCount
        }
        if (f.timestamp - lastPush >= UI_UPDATE_MS) {
          lastPush = f.timestamp
          st.pushFrame(f)
        }
      })
      engine.start()
    } catch (err) {
      stopCamera(streamRef.current, video)
      streamRef.current = null
      const message = err instanceof CameraError ? err.message : `Vision model failed to load: ${(err as Error).message}`
      s.setCamera('error', message)
      s.setModel(err instanceof CameraError ? 'idle' : 'error')
      s.log('fail', 'session', message)
    }
  }, [videoRef, canvasRef])

  useEffect(() => {
    if (engineRef.current) engineRef.current.overlay.showMesh = showMesh
  }, [showMesh])

  useEffect(() => stop, [stop])

  return { start, stop, runnerRef, engineRef }
}
