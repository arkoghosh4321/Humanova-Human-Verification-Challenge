import { motion } from 'motion/react'
import { useRef } from 'react'
import { AgentActivity } from '../components/console/AgentActivity'
import { CameraStage } from '../components/console/CameraStage'
import { ChallengePanel } from '../components/console/ChallengePanel'
import { ProctorPanel } from '../components/console/ProctorPanel'
import { EventLog } from '../components/console/EventLog'
import { EyesPanel, PosePanel, PresencePanel, QualityPanel, SpoofPanel } from '../components/console/Telemetry'
import { Dot, ease } from '../components/ui'
import { useVisionSession } from '../hooks/useVisionSession'
import { useVerification } from '../store/verificationStore'

function SessionBar({ onStop }: { onStop: () => void }) {
  const sessionId = useVerification((s) => s.sessionId)
  const camera = useVerification((s) => s.camera)
  const model = useVerification((s) => s.model)
  const showMesh = useVerification((s) => s.showMesh)
  const toggleMesh = useVerification((s) => s.toggleMesh)

  const camTone = camera === 'live' ? 'pass' : camera === 'error' ? 'fail' : camera === 'requesting' ? 'warn' : 'mute'
  const modelTone = model === 'ready' ? 'pass' : model === 'error' ? 'fail' : model === 'loading' ? 'warn' : 'mute'

  return (
    <div className="flex flex-wrap items-end justify-between gap-6">
      <div>
        <div className="kicker">Verification console</div>
        <h1 className="mt-2 text-[clamp(1.8rem,3.4vw,2.8rem)] font-light leading-none tracking-[-0.035em]">
          Agentic <span className="font-serif italic text-ember">verification</span>
        </h1>
      </div>
      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
        <span className="rounded-full border border-line px-3 py-1.5 text-ink-mute">session <span className="text-ink-dim">{sessionId}</span> · local</span>
        <span className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-ink-dim"><Dot tone={camTone} /> camera {camera}</span>
        <span className="flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-ink-dim"><Dot tone={modelTone} /> model {model}</span>
        <button onClick={toggleMesh} className="rounded-full border border-line px-3 py-1.5 text-ink-dim transition-colors hover:border-line-strong hover:text-ink">
          mesh {showMesh ? 'on' : 'off'}
        </button>
        {camera === 'live' && (
          <button onClick={onStop} className="rounded-full border border-fail/40 px-3 py-1.5 text-fail transition-colors hover:bg-fail/10">
            stop sensor
          </button>
        )}
      </div>
    </div>
  )
}

export default function Verification() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { start, stop, startMonitoring, stopMonitoring, runnerRef } = useVisionSession(videoRef, canvasRef)
  const live = useVerification((s) => s.camera === 'live')
  const proctorPhase = useVerification((s) => s.proctor.phase)

  const stagger = (i: number) => ({ initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.8, ease, delay: 0.1 + i * 0.07 } })

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-16 pt-24 md:px-10">
      <motion.div {...stagger(0)}><SessionBar onStop={stop} /></motion.div>

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-4">
          <motion.div {...stagger(1)}>
            <CameraStage videoRef={videoRef} canvasRef={canvasRef} runnerRef={runnerRef} onStart={start} />
          </motion.div>
          {proctorPhase !== 'idle' && (
            <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease }}>
              <ProctorPanel onEnd={() => void stopMonitoring()} />
            </motion.div>
          )}
          <motion.div {...stagger(2)}>
            <ChallengePanel canRun={live} onRun={() => void runnerRef.current?.start()} onStartMonitoring={() => void startMonitoring()} />
          </motion.div>
        </div>

        <div className="flex flex-col gap-4">
          <motion.div {...stagger(2)}><PresencePanel /></motion.div>
          <motion.div {...stagger(3)}><PosePanel /></motion.div>
          <motion.div {...stagger(3)}><SpoofPanel /></motion.div>
          <motion.div {...stagger(4)}><EyesPanel /></motion.div>
          <motion.div {...stagger(5)}><QualityPanel /></motion.div>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <motion.div {...stagger(6)}><AgentActivity /></motion.div>
        <motion.div {...stagger(7)}><EventLog /></motion.div>
      </div>
    </div>
  )
}
