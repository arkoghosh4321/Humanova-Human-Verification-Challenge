import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { AudioMonitor } from '../audio/audioMonitor'
import { ChallengeRunner } from '../challenges/challengeRunner'
import { ProctorController } from '../proctoring/proctorController'
import { useVerification } from '../store/verificationStore'
import { CameraError, startCamera, stopCamera } from '../vision/camera'
import { CrowdScanner } from '../vision/crowdScanner'
import { loadFaceLandmarker } from '../vision/faceLandmarker'
import { SpoofMonitor } from '../vision/spoofInference'
import { VisionEngine } from '../vision/visionEngine'

const UI_UPDATE_MS = 90

/** Owns camera → model → engine → runner lifecycle for the console page. */
export function useVisionSession(videoRef: RefObject<HTMLVideoElement | null>, canvasRef: RefObject<HTMLCanvasElement | null>) {
  const streamRef = useRef<MediaStream | null>(null)
  const engineRef = useRef<VisionEngine | null>(null)
  const runnerRef = useRef<ChallengeRunner | null>(null)
  const audioRef = useRef<AudioMonitor | null>(null)
  const spoofRef = useRef<SpoofMonitor | null>(null)
  const proctorRef = useRef<ProctorController | null>(null)
  const showMesh = useVerification((s) => s.showMesh)

  /** Releases camera, microphone and engines. A finished run (decision + report) is kept so the Report page can show it. */
  const teardown = useCallback(() => {
    proctorRef.current?.abandon()
    proctorRef.current = null
    runnerRef.current?.cancel()
    runnerRef.current = null
    engineRef.current?.stop()
    engineRef.current = null
    audioRef.current?.stop()
    audioRef.current = null
    spoofRef.current = null
    stopCamera(streamRef.current, videoRef.current)
    streamRef.current = null
    const s = useVerification.getState()
    s.setCamera('idle')
    s.setSpoofModel('idle')
    s.setAudio('idle')
    if (s.proctor.phase === 'calibrating' || s.proctor.phase === 'running') s.patchProctor({ phase: 'ended', live: null })
    if (s.run.phase !== 'complete') s.resetRun()
  }, [videoRef])

  const stop = useCallback(() => {
    teardown()
    useVerification.getState().resetRun()
    useVerification.getState().resetProctor()
  }, [teardown])

  /** Continuous monitoring for the exam / interview — only after a PASS_CHECKS decision. */
  const startMonitoring = useCallback(async () => {
    const engine = engineRef.current
    const s = useVerification.getState()
    if (!engine || s.run.decision?.status !== 'PASS_CHECKS') return
    const controller = new ProctorController(engine, audioRef.current, runnerRef.current?.serverClient ?? null, spoofRef.current)
    proctorRef.current = controller
    await controller.start()
  }, [])

  const stopMonitoring = useCallback(async () => {
    await proctorRef.current?.stop()
    proctorRef.current = null
  }, [])

  const start = useCallback(async () => {
    const video = videoRef.current
    const canvas = canvasRef.current
    const s = useVerification.getState()
    if (!video || !canvas || engineRef.current) return

    s.setCamera('requesting')
    s.setModel('loading')
    s.log('info', 'session', 'Requesting camera and microphone permission')

    // Microphone starts alongside the camera but never blocks it: without it the
    // voice challenge fails and audio monitoring is disabled, both of which are logged.
    const audio = new AudioMonitor()
    audioRef.current = audio
    s.setAudio('requesting')
    audio
      .start()
      .then(() => {
        const st = useVerification.getState()
        st.setAudio('live')
        st.log('pass', 'vision', 'Microphone live · levels only, nothing recorded')
      })
      .catch((err) => {
        const st = useVerification.getState()
        const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError')
        st.setAudio(denied ? 'denied' : 'error')
        st.log('fail', 'vision', denied ? 'Microphone permission denied — voice check will fail' : `Microphone unavailable: ${(err as Error).message}`)
      })

    try {
      // Load the model in parallel with the permission prompt.
      const [stream, loaded] = await Promise.all([startCamera(video), loadFaceLandmarker()])
      streamRef.current = stream
      const track = stream.getVideoTracks()[0]?.getSettings()
      s.setCamera('live')
      s.setModel('ready', loaded.delegate)
      s.log('pass', 'vision', `Camera live · ${track?.width ?? '?'}×${track?.height ?? '?'} · face tracking on-device`)

      // The crowd scanner (small / distant faces) is an add-on: if it can't load,
      // verification still works with the landmarker alone, and we say so in the log.
      const scanner = await CrowdScanner.load().catch((err: Error) => {
        s.log('warn', 'vision', `Wide-area face scan unavailable: ${err.message}`)
        return null
      })
      if (scanner) s.log('pass', 'vision', 'Wide-area face scan on · distant faces are counted')
      const engine = new VisionEngine(video, canvas, loaded.landmarker, scanner)
      engine.overlay.showMesh = useVerification.getState().showMesh
      engineRef.current = engine

      // Anti-spoof model loads in the background; challenges still run if it fails,
      // and the server's policy then reports the missing evidence (rule R3).
      const spoof = new SpoofMonitor(video)
      spoofRef.current = spoof
      s.setSpoofModel('loading')
      spoof
        .load()
        .then(() => {
          const st = useVerification.getState()
          st.setSpoofModel('ready')
          st.log('pass', 'vision', 'Anti-spoof model ready · on-device')
          engine.subscribe(spoof.onFrame)
          spoof.subscribe((sample) => useVerification.getState().pushSpoof(sample))
          let reported = false
          spoof.onError((e) => {
            if (reported) return // one log line, not one per frame
            reported = true
            useVerification.getState().log('fail', 'vision', `Anti-spoof inference error: ${e.message}`)
          })
        })
        .catch((err) => {
          const st = useVerification.getState()
          st.setSpoofModel('error')
          st.log('fail', 'vision', `Anti-spoof model failed to load: ${(err as Error).message}`)
        })
      runnerRef.current = new ChallengeRunner(engine, spoof, audio)

      let lastPush = 0
      let lastCount = -1
      engine.subscribe((f) => {
        const st = useVerification.getState()
        // During monitoring the proctor engine reports presence with debouncing; skip the raw transitions.
        const monitoring = st.proctor.phase === 'calibrating' || st.proctor.phase === 'running'
        if (f.faceCount !== lastCount && !monitoring) {
          if (f.faceCount === 0) st.log('warn', 'vision', 'No face detected')
          else if (f.faceCount === 1) st.log('info', 'vision', 'Single face locked')
          else st.log('fail', 'vision', `${f.faceCount} faces detected — verification must pause`)
        }
        lastCount = f.faceCount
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

  useEffect(() => teardown, [teardown])

  return { start, stop, startMonitoring, stopMonitoring, runnerRef, engineRef }
}
