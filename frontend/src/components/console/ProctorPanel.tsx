import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EVENT_LABEL } from '../../proctoring/proctorController'
import { PROCTOR_LIMITS } from '../../proctoring/proctorEngine'
import type { MonitoringEventType } from '../../services/sessionService'
import { useVerification } from '../../store/verificationStore'
import { Dot, ease } from '../ui'
import { Panel } from './Instruments'

const SEVERE: MonitoringEventType[] = ['frequent_head_movement', 'frequent_eye_movement', 'multiple_faces', 'foreign_speech', 'spoof_suspected', 'spot_check_failed']

const STATUS_STYLE = {
  CLEAN: 'text-pass border-pass/40 bg-pass/5',
  WARNED: 'text-warn border-warn/40 bg-warn/5',
  FLAGGED: 'text-fail border-fail/50 bg-fail/10',
} as const

function useElapsed(startedAt: number | null, running: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [running])
  if (!startedAt) return '00:00'
  const s = Math.max(0, Math.floor((now - startedAt) / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function Indicator({ label, ok, value, warnTone = 'warn' }: { label: string; ok: boolean | null; value: string; warnTone?: 'warn' | 'fail' }) {
  const tone = ok === null ? 'mute' : ok ? 'pass' : warnTone
  const c = { pass: 'text-pass', warn: 'text-warn', fail: 'text-fail', mute: 'text-ink-mute' }[tone]
  return (
    <div className="rounded-lg border border-line bg-field p-3">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-mute">{label}</span>
        <Dot tone={tone === 'mute' ? 'mute' : tone} />
      </div>
      <div className={`mt-1.5 text-[14px] ${c}`}>{value}</div>
    </div>
  )
}

export function ProctorPanel({ onEnd }: { onEnd: () => void }) {
  const p = useVerification((s) => s.proctor)
  const audio = useVerification((s) => s.audio)
  const hasReport = useVerification((s) => !!s.run.report?.monitoring)
  const active = p.phase === 'calibrating' || p.phase === 'running'
  const elapsed = useElapsed(p.startedAt, active)
  const live = p.live
  const L = PROCTOR_LIMITS

  const speakerLabel = { silent: 'Quiet', candidate: 'Candidate speaking', other: 'Another voice!', unavailable: audio === 'denied' ? 'Mic denied' : 'Mic off' }
  const level = live?.audioDb ?? null
  const levelPct = level === null ? 0 : Math.max(0, Math.min(1, (level + 70) / 60))

  return (
    <Panel
      title="Exam monitoring"
      aside={p.phase === 'calibrating' ? <span className="text-ember">calibrating…</span> : p.phase === 'running' ? <span className="text-pass">live · {p.mode}</span> : p.phase}
    >
      <div className="flex flex-wrap items-center gap-4">
        <motion.span key={p.status} initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.4, ease }}
          className={`rounded-full border px-4 py-1.5 font-mono text-[13px] tracking-[0.1em] ${STATUS_STYLE[p.status]}`}>
          {p.status}
        </motion.span>
        <span className="tabular font-mono text-[22px] text-ink">{elapsed}</span>
        <div className="min-w-[180px] flex-1">
          <div className="flex justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-ink-mute">
            <span>penalty points</span>
            <span className="tabular text-ink-dim">{p.points} / {p.flagPoints} → flag</span>
          </div>
          <div className="mt-1.5 h-[4px] overflow-hidden rounded-full bg-line">
            <motion.div className={`h-full ${p.status === 'FLAGGED' ? 'bg-fail' : p.points ? 'bg-warn' : 'bg-pass'}`}
              animate={{ width: `${Math.min(100, (p.points / p.flagPoints) * 100)}%` }} transition={{ type: 'spring', stiffness: 160, damping: 24 }} />
          </div>
        </div>
      </div>

      {active && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-5">
            <Indicator label="Face" ok={live ? live.face === 'ok' : null} warnTone={live?.face === 'multiple' ? 'fail' : 'warn'}
              value={!live ? '—' : live.face === 'ok' ? 'Present' : live.face === 'none' ? 'Not visible' : 'Multiple faces'} />
            <Indicator label="Head" ok={live?.calibrated ? live.head === 'ok' : null}
              value={!live?.calibrated ? 'Calibrating' : live.head === 'ok' ? 'Facing screen' : `Turned ${live.yawDelta !== null ? Math.abs(live.yawDelta).toFixed(0) + '°' : ''}`} />
            <Indicator label="Eyes" ok={live?.calibrated ? live.eyes === 'ok' : null}
              value={!live?.calibrated ? 'Calibrating' : live.eyes === 'ok' ? 'On screen' : 'Looking away'} />
            <Indicator label="Voice" ok={!live || live.speaker === 'unavailable' ? null : live.speaker !== 'other'} warnTone="fail"
              value={live ? speakerLabel[live.speaker] : '—'} />
            <Indicator label="Camera image" ok={live?.spoofMean == null ? null : live.spoofMean >= L.spoofRecover} warnTone={live?.spoofMean != null && live.spoofMean < L.spoofLow ? 'fail' : 'warn'}
              value={live?.spoofMean == null ? 'Checking' : live.spoofMean >= L.spoofRecover ? 'Live person' : live.spoofMean < L.spoofLow ? 'Looks like a photo/screen' : 'Unclear'} />
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <div className="flex justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-ink-mute">
                <span>mic level</span><span className="tabular">{level === null ? '—' : `${level.toFixed(0)} dB`}</span>
              </div>
              <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-line">
                <div className={`h-full transition-[width] duration-150 ${live?.speaker === 'other' ? 'bg-fail' : 'bg-ink-dim'}`} style={{ width: `${levelPct * 100}%` }} />
              </div>
            </div>
            <div className="font-mono text-[11px] text-ink-mute">
              head turns / 60 s <span className={`tabular ${(live?.headTurns60s ?? 0) >= L.headTurnsPerWindow - 1 ? 'text-warn' : 'text-ink-dim'}`}>{live?.headTurns60s ?? 0} / {L.headTurnsPerWindow}</span>
            </div>
            <div className="font-mono text-[11px] text-ink-mute">
              glances / 60 s <span className={`tabular ${(live?.glances60s ?? 0) >= L.glancesPerWindow - 2 ? 'text-warn' : 'text-ink-dim'}`}>{live?.glances60s ?? 0} / {L.glancesPerWindow}</span>
            </div>
          </div>
        </>
      )}

      <div className="mt-4 max-h-[180px] overflow-y-auto">
        {p.events.length === 0 ? (
          <p className="text-[13px] text-ink-mute">{active ? 'No suspicious behaviour so far.' : 'No events recorded.'}</p>
        ) : (
          <ul className="space-y-1.5">
            <AnimatePresence initial={false}>
              {p.events.map((e) => (
                <motion.li key={`${e.type}-${e.atMs}`} layout initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
                  className="grid grid-cols-[52px_150px_1fr] gap-2 font-mono text-[11.5px]">
                  <span className="tabular text-ink-mute">{Math.floor(e.atMs / 60000)}:{String(Math.floor(e.atMs / 1000) % 60).padStart(2, '0')}</span>
                  <span className={e.type === 'spot_check_passed' ? 'text-pass' : SEVERE.includes(e.type) ? 'text-fail' : 'text-warn'}>
                    {EVENT_LABEL[e.type]}
                  </span>
                  <span className="text-ink-dim">{e.detail}</span>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {active ? (
          <button onClick={onEnd} className="rounded-full border border-fail/50 px-5 py-2 text-[13px] text-fail transition-colors hover:bg-fail/10">
            End monitoring
          </button>
        ) : hasReport ? (
          <Link to="/report/monitoring" className="rounded-full border border-line-strong px-5 py-2 text-[13px] transition-colors hover:border-ember hover:text-ember">
            View monitoring report →
          </Link>
        ) : null}
        <span className="text-[12px] text-ink-mute">Audio is analysed as levels only — nothing is recorded.</span>
      </div>
    </Panel>
  )
}
