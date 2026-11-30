import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { ChallengeRunner } from '../../challenges/challengeRunner'
import { CHALLENGE_META } from '../../challenges/challengeTypes'
import { useVerification } from '../../store/verificationStore'
import { ISSUE_COPY } from '../../vision/qualityCheck'
import { ChallengeGlyph } from '../ChallengeGlyph'
import { ease } from '../ui'

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
  runnerRef: RefObject<ChallengeRunner | null>
  onStart: () => void
}

export function CameraStage({ videoRef, canvasRef, runnerRef, onStart }: Props) {
  const camera = useVerification((s) => s.camera)
  const cameraError = useVerification((s) => s.cameraError)
  const live = camera === 'live'

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-line bg-[#07080a] sm:aspect-video">
      <video ref={videoRef} className="absolute inset-0 size-full -scale-x-100 object-cover" playsInline muted />
      <canvas ref={canvasRef} className="absolute inset-0 size-full -scale-x-100 object-cover" />
      {live && <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(7,8,10,.65))]" />}

      <StageFrame live={live} />
      {live && <FaceStatusChip />}
      {live && <QualityPrompt />}
      {live && <ChallengeOverlay runnerRef={runnerRef} />}
      {live && <ProctorOverlay />}

      <AnimatePresence>
        {!live && (
          <motion.div key="poster" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 1.03 }} transition={{ duration: 0.6, ease }}
            className="absolute inset-0 grid place-items-center">
            <div className="grid-field absolute inset-0 opacity-70" />
            {camera === 'requesting' ? <Initialising /> : <Poster error={cameraError} onStart={onStart} />}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function StageFrame({ live }: { live: boolean }) {
  const fps = useVerification((s) => s.frame?.fps ?? 0)
  return (
    <div className="pointer-events-none absolute inset-0 font-mono text-[10.5px] uppercase tracking-[0.14em]">
      {['left-3 top-3 border-l border-t', 'right-3 top-3 border-r border-t', 'left-3 bottom-3 border-l border-b', 'right-3 bottom-3 border-r border-b'].map((c) => (
        <span key={c} className={`absolute size-5 border-ink/40 ${c}`} />
      ))}
      <div className="absolute left-6 top-5 text-ink-mute">CAM-01 · mirrored</div>
      <div className="absolute right-6 top-5 flex items-center gap-2 text-ink-mute">
        {live ? (
          <>
            <span className="size-1.5 animate-pulse rounded-full bg-ember" />
            <span className="tabular">{fps} fps · on-device</span>
          </>
        ) : (
          'standby'
        )}
      </div>
    </div>
  )
}

function Poster({ error, onStart }: { error: string | null; onStart: () => void }) {
  return (
    <div className="relative max-w-md px-6 text-center">
      <div className="mx-auto mb-7 grid size-20 place-items-center rounded-full border border-line-strong">
        <div className="size-12 rounded-full border border-dashed border-ember/70 animate-[spin_10s_linear_infinite]" />
      </div>
      <h2 className="text-2xl font-light tracking-tight">{error ? 'Camera unavailable' : 'Sensor on standby'}</h2>
      <p className={`mt-3 text-[14px] leading-relaxed ${error ? 'text-fail' : 'text-ink-mute'}`}>
        {error ?? 'Camera and microphone are analysed inside this tab. No video or audio is uploaded or stored.'}
      </p>
      <button onClick={onStart} className="group mt-8 inline-flex items-center gap-3 rounded-full bg-ink px-6 py-3 text-[14px] font-medium text-field transition-transform hover:scale-[1.03] active:scale-[0.98]">
        <span className="size-2 rounded-full bg-ember" />
        {error ? 'Try again' : 'Initialise sensor'}
      </button>
    </div>
  )
}

function Initialising() {
  return (
    <div className="relative w-full max-w-xs text-center">
      <div className="relative mx-auto h-28 w-44 overflow-hidden rounded-md border border-line-strong">
        <div className="absolute inset-x-0 h-1/2 animate-scan bg-gradient-to-b from-transparent via-ember/25 to-transparent" />
        <div className="absolute inset-x-0 top-1/2 h-px bg-ember/60" />
      </div>
      <div className="mt-6 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-dim">
        Loading face model<span className="animate-blink-caret">_</span>
      </div>
      <div className="mt-2 text-[13px] text-ink-mute">Approve the camera prompt in your browser.</div>
    </div>
  )
}

function FaceStatusChip() {
  const count = useVerification((s) => s.frame?.faceCount ?? -1)
  if (count < 0) return null
  const cfg =
    count === 1 ? { t: 'Single face locked', c: 'text-pass border-pass/40', d: 'bg-pass' }
    : count === 0 ? { t: 'No face detected', c: 'text-warn border-warn/40', d: 'bg-warn' }
    : { t: `${count} faces · paused`, c: 'text-fail border-fail/50', d: 'bg-fail' }
  return (
    <div className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2">
      <AnimatePresence mode="wait">
        <motion.div key={cfg.t} initial={{ y: -10, opacity: 0, filter: 'blur(4px)' }} animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }} exit={{ y: 6, opacity: 0 }} transition={{ duration: 0.35, ease }}
          className={`flex items-center gap-2 rounded-full border bg-field/80 px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.12em] backdrop-blur ${cfg.c}`}>
          <span className={`size-1.5 rounded-full ${cfg.d}`} />
          {cfg.t}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

function QualityPrompt() {
  const issue = useVerification((s) => s.frame?.quality.issues.find((i) => i !== 'no_face' && i !== 'multiple_faces'))
  const phase = useVerification((s) => s.run.phase)
  const busy = phase === 'active' || phase === 'countdown' || phase === 'paused' || phase === 'thinking'
  return (
    <AnimatePresence>
      {issue && !busy && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}
          className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-warn/40 bg-field/85 px-4 py-2 text-[13px] text-warn backdrop-blur">
          {ISSUE_COPY[issue]}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function ChallengeOverlay({ runnerRef }: { runnerRef: RefObject<ChallengeRunner | null> }) {
  const run = useVerification((s) => s.run)
  const spec = run.sequence[run.index]
  const last = run.results[run.results.length - 1]
  const meta = spec ? CHALLENGE_META[spec.type] : null

  return (
    <>
      {spec?.type === 'follow_dot' && (run.phase === 'active' || run.phase === 'paused') && <FollowDot runnerRef={runnerRef} />}
      {spec?.type === 'spoof_scan' && run.phase === 'active' && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute inset-x-0 h-1/3 animate-scan bg-gradient-to-b from-transparent via-ember/20 to-transparent" />
          <div className="absolute inset-[12%] rounded-[40%] border border-dashed border-ember/50" />
        </div>
      )}

      <AnimatePresence mode="wait">
        {run.phase === 'countdown' && meta && (
          <motion.div key={`cd-${run.index}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-0 grid place-items-center bg-field/55 backdrop-blur-[2px]">
            <div className="max-w-lg px-6 text-center">
              <div className="kicker">
                Challenge {run.index + 1}
                {spec.purpose && spec.purpose !== 'required' && <span className="text-ember"> · {spec.purpose}</span>}
              </div>
              <div className="mt-3 text-[clamp(1.4rem,3vw,2.2rem)] font-light tracking-tight">{meta.instruction}</div>
              {spec.digits && <Digits digits={spec.digits} />}
              {spec.guidance && <div className="mt-2 text-[13px] text-warn">{spec.guidance}</div>}
              {spec.rationale && <div className="mt-2 font-mono text-[11px] text-ink-mute">agent: {spec.rationale}</div>}
              <AnimatePresence mode="popLayout">
                <motion.div key={run.countdown} initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }} transition={{ duration: 0.4, ease }}
                  className="mt-4 font-serif text-7xl italic text-ember">{run.countdown}</motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        )}

        {(run.phase === 'active' || run.phase === 'paused') && meta && (
          <motion.div key={`act-${run.index}`} initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }} transition={{ duration: 0.5, ease }}
            className="pointer-events-none absolute inset-x-4 bottom-4 mx-auto max-w-lg rounded-xl border border-line-strong bg-field/85 p-4 backdrop-blur-md">
            <div className="flex items-center justify-between">
              <span className="kicker">{run.phase === 'paused' ? <span className="text-warn">Paused · {run.pausedReason}</span> : `Challenge ${run.index + 1} / ${run.sequence.length}`}</span>
              <span className="tabular font-mono text-[11px] text-ink-dim">{Math.round(run.progress * 100)}%</span>
            </div>
            <div className="mt-1.5 text-lg tracking-tight">{meta.instruction}</div>
            {spec.digits && (
              <div className="mt-2 flex items-center justify-between">
                <Digits digits={spec.digits} small />
                <Listening />
              </div>
            )}
            <div className="mt-3 h-[3px] overflow-hidden rounded-full bg-line">
              <motion.div className="h-full bg-ember" animate={{ width: `${run.progress * 100}%` }} transition={{ type: 'spring', stiffness: 200, damping: 28 }} />
            </div>
          </motion.div>
        )}

        {run.phase === 'thinking' && (
          <motion.div key="thinking" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center">
            <div className="flex items-center gap-3 rounded-full border border-ember/40 bg-field/85 px-4 py-2 backdrop-blur">
              <span className="flex gap-1">
                {[0, 1, 2].map((i) => (
                  <motion.span key={i} className="size-1.5 rounded-full bg-ember" animate={{ opacity: [0.2, 1, 0.2] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />
                ))}
              </span>
              <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-dim">Agent planning next step</span>
            </div>
          </motion.div>
        )}

        {run.phase === 'review' && last && (
          <motion.div key={`rev-${last.id}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-0 grid place-items-center">
            <motion.div initial={{ scale: 0.8 }} animate={{ scale: 1 }} transition={{ duration: 0.5, ease }}
              className={`rounded-full border px-6 py-3 font-mono text-[13px] uppercase tracking-[0.14em] backdrop-blur ${last.passed ? 'border-pass/50 bg-pass/10 text-pass' : 'border-fail/50 bg-fail/10 text-fail'}`}>
              {last.passed ? '✓ Satisfied' : '✕ Not satisfied'}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

function Digits({ digits, small = false }: { digits: string; small?: boolean }) {
  return (
    <div className={`flex justify-center gap-2 ${small ? '' : 'mt-4'}`}>
      {digits.split('').map((d, i) => (
        <motion.span key={i} initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: i * 0.08, duration: 0.4, ease }}
          className={`grid place-items-center rounded-md border border-ember/50 bg-ember-soft font-mono text-ink ${small ? 'size-9 text-xl' : 'size-14 text-3xl'}`}>
          {d}
        </motion.span>
      ))}
    </div>
  )
}

/** Live mic level while the voice challenge listens. */
function Listening() {
  const audio = useVerification((s) => s.audio)
  return (
    <span className={`font-mono text-[11px] uppercase tracking-[0.12em] ${audio === 'live' ? 'animate-pulse text-pass' : 'text-fail'}`}>
      {audio === 'live' ? '● listening' : 'mic unavailable'}
    </span>
  )
}

/** Surprise live check: big, centred and timed — the candidate must act now. */
function SpotCheckCard({ check }: { check: NonNullable<ReturnType<typeof useVerification.getState>['proctor']['spotCheck']> }) {
  const meta = CHALLENGE_META[check.spec.type]
  const seconds = Math.ceil(check.remainingMs / 1000)
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="pointer-events-none absolute inset-0 grid place-items-center bg-field/50 backdrop-blur-[2px]">
      <motion.div initial={{ scale: 0.9, y: 12 }} animate={{ scale: 1, y: 0 }} transition={{ duration: 0.4, ease }}
        className="w-[min(92%,30rem)] rounded-2xl border border-ember/60 bg-field/90 p-6 text-center shadow-2xl">
        <div className="flex items-center justify-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-ember">
          <span className="size-1.5 animate-pulse rounded-full bg-ember" /> Live check
        </div>
        <div className="mx-auto mt-4 size-16"><ChallengeGlyph type={check.spec.type} /></div>
        <div className="mt-3 text-[clamp(1.3rem,3vw,1.9rem)] font-light tracking-tight">{meta.instruction}</div>
        <p className="mt-1 text-[13px] text-ink-mute">Please respond now — this confirms you are live in front of the camera.</p>
        <div className="mt-5 flex items-center gap-3">
          <div className="h-[4px] flex-1 overflow-hidden rounded-full bg-line">
            <motion.div className="h-full bg-ember" animate={{ width: `${Math.round(check.progress * 100)}%` }} transition={{ type: 'spring', stiffness: 200, damping: 28 }} />
          </div>
          <span className="tabular w-8 text-right font-mono text-[13px] text-ink-dim">{seconds}s</span>
        </div>
      </motion.div>
    </motion.div>
  )
}

/** Monitoring overlays: calibration prompt, live checks and warning banners. */
function ProctorOverlay() {
  const phase = useVerification((s) => s.proctor.phase)
  const warning = useVerification((s) => s.proctor.warning)
  const status = useVerification((s) => s.proctor.status)
  const spotCheck = useVerification((s) => s.proctor.spotCheck)
  const [shown, setShown] = useState<string | null>(null)

  useEffect(() => {
    if (!warning) return
    setShown(warning.id)
    const t = setTimeout(() => setShown(null), warning.severity === 'major' ? 6000 : 4000)
    return () => clearTimeout(t)
  }, [warning])

  const monitoring = phase === 'calibrating' || phase === 'running'
  return (
    <>
      {monitoring && (
        <div className="pointer-events-none absolute left-6 top-12 flex items-center gap-2 rounded-full border border-line-strong bg-field/80 px-3 py-1 font-mono text-[10.5px] uppercase tracking-[0.14em] backdrop-blur">
          <span className={`size-1.5 animate-pulse rounded-full ${status === 'FLAGGED' ? 'bg-fail' : status === 'WARNED' ? 'bg-warn' : 'bg-pass'}`} />
          <span className="text-ink-dim">monitoring · {status.toLowerCase()}</span>
        </div>
      )}
      <AnimatePresence>
        {phase === 'calibrating' && (
          <motion.div key="calib" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center">
            <div className="rounded-xl border border-ember/40 bg-field/85 px-5 py-3 text-center backdrop-blur">
              <div className="text-[15px]">Look at the screen as you normally will during the exam</div>
              <div className="mt-0.5 font-mono text-[11px] text-ink-mute">calibrating your position…</div>
            </div>
          </motion.div>
        )}
        {spotCheck && <SpotCheckCard key="spot" check={spotCheck} />}
        {warning && shown === warning.id && !spotCheck && (
          <motion.div key={warning.id} initial={{ y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -20, opacity: 0 }} transition={{ duration: 0.4, ease }}
            className="pointer-events-none absolute inset-x-4 top-14 flex justify-center">
            <div className={`flex max-w-xl items-start gap-3 rounded-xl border px-5 py-3 shadow-2xl backdrop-blur-md ${
              warning.severity === 'ok' ? 'border-pass/60 bg-[#0b2a1d]/90 text-pass'
              : warning.flagged || warning.severity === 'major' ? 'border-fail/60 bg-[#2a0d12]/90 text-fail' : 'border-warn/60 bg-[#2a2008]/90 text-warn'}`}>
              <span className="mt-0.5 text-lg leading-none">{warning.severity === 'ok' ? '✓' : warning.flagged ? '⛔' : '⚠'}</span>
              <div>
                <div className="font-mono text-[10.5px] uppercase tracking-[0.14em] opacity-80">{warning.severity === 'ok' ? 'live check passed' : warning.flagged ? 'flagged for review' : warning.severity === 'major' ? 'serious warning' : 'warning'}</div>
                <div className="mt-0.5 text-[15px] text-ink">{warning.message}</div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

/** The target is positioned every animation frame straight from the runner, bypassing React renders. */
function FollowDot({ runnerRef }: { runnerRef: RefObject<ChallengeRunner | null> }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    const loop = () => {
      const x = runnerRef.current?.dotX()
      if (ref.current && x !== null && x !== undefined) ref.current.style.left = `${50 + x * 40}%`
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [runnerRef])
  return (
    <div ref={ref} className="pointer-events-none absolute top-[16%] -translate-x-1/2" style={{ left: '50%' }}>
      <span className="absolute -inset-4 animate-ping rounded-full bg-ember/30" />
      <span className="relative block size-5 rounded-full bg-ember shadow-[0_0_24px_6px_rgba(255,106,43,.55)]" />
    </div>
  )
}
