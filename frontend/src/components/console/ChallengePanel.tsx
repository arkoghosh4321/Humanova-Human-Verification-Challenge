import { AnimatePresence, motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { CHALLENGE_META, type Decision, type ProvisionalStatus } from '../../challenges/challengeTypes'
import { useVerification } from '../../store/verificationStore'
import { ChallengeGlyph } from '../ChallengeGlyph'
import { ExplanationSource } from '../ExplanationSource'
import { ease } from '../ui'
import { Panel } from './Instruments'

const STATUS_STYLE: Record<ProvisionalStatus, { c: string; label: string }> = {
  PASS_CHECKS: { c: 'text-pass border-pass/40', label: 'Required checks satisfied' },
  RETRY: { c: 'text-warn border-warn/40', label: 'Another attempt is appropriate' },
  INCONCLUSIVE: { c: 'text-warn border-warn/40', label: 'Evidence is insufficient' },
  ESCALATE: { c: 'text-fail border-fail/40', label: 'Human review or another method needed' },
}

const OUTCOME: Record<string, { icon: string; c: string }> = {
  pass: { icon: '✓', c: 'text-pass' },
  warn: { icon: '!', c: 'text-warn' },
  fail: { icon: '✕', c: 'text-fail' },
  skip: { icon: '–', c: 'text-ink-mute' },
}

function DecisionCard({ d }: { d: Decision }) {
  const s = STATUS_STYLE[d.status]
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }} className={`mt-4 overflow-hidden rounded-lg border bg-field ${s.c}`}>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line p-4">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-mute">
            {d.source === 'server' ? `policy engine · ${d.policyVersion ?? ''}` : 'provisional · local rules · not server-validated'}
          </div>
          <div className="mt-1 font-mono text-2xl tracking-[0.06em]">{d.status}</div>
          <div className="text-[13px] text-ink-dim">{s.label}</div>
        </div>
        {d.riskScore !== null && (
          <div className="min-w-[150px]">
            <div className="flex justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-ink-mute">
              <span>risk (display)</span>
              <span className="tabular text-ink-dim">{d.riskScore.toFixed(0)}/100</span>
            </div>
            <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-line">
              <motion.div className="h-full bg-gradient-to-r from-pass via-warn to-fail" initial={{ width: 0 }} animate={{ width: `${d.riskScore}%` }} transition={{ duration: 1.2, ease }} />
            </div>
            <div className="mt-1 font-mono text-[9.5px] text-ink-mute">uncalibrated · not used to decide</div>
          </div>
        )}
      </div>
      <div className="border-b border-line p-4">
        <p className="text-[13.5px] leading-relaxed text-ink-dim">{d.explanation}</p>
        <ExplanationSource d={d} />
      </div>
      {d.spoof && (
        <div className="grid grid-cols-3 gap-3 border-b border-line px-4 py-3 font-mono text-[11px]">
          <span className="text-ink-mute">anti-spoof frames <span className="text-ink-dim">{d.spoof.frames}</span></span>
          <span className="text-ink-mute">attack score <span className={d.spoof.attackScore >= 0.5 ? 'text-fail' : 'text-ink-dim'}>{d.spoof.attackScore.toFixed(2)}</span></span>
          <span className="text-ink-mute">frames flagged <span className="text-ink-dim">{Math.round(d.spoof.attackFrameRatio * 100)}%</span></span>
        </div>
      )}
      {d.rules.length > 0 && (
        <ul className="divide-y divide-line">
          {d.rules.map((r, i) => (
            <motion.li key={r.rule} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + i * 0.07 }}
              className="grid grid-cols-[28px_120px_1fr] items-start gap-2 px-4 py-2.5 text-[12.5px]">
              <span className={`font-mono ${OUTCOME[r.outcome].c}`}>{OUTCOME[r.outcome].icon}</span>
              <span className="font-mono text-[11px] text-ink-dim">{r.rule} · {r.title}</span>
              <span className="text-ink-mute">{r.detail}</span>
            </motion.li>
          ))}
        </ul>
      )}
    </motion.div>
  )
}

export function ChallengePanel({ onRun, canRun, onStartMonitoring }: { onRun: () => void; canRun: boolean; onStartMonitoring?: () => void }) {
  const run = useVerification((s) => s.run)
  const faceOk = useVerification((s) => s.frame?.faceCount === 1)
  const proctorPhase = useVerification((s) => s.proctor.phase)
  const monitoring = proctorPhase === 'calibrating' || proctorPhase === 'running'
  const busy = (run.phase !== 'idle' && run.phase !== 'complete') || monitoring

  return (
    <Panel title="Challenge sequence" aside={run.sessionId ? `${run.mode} · ${run.sessionId.slice(0, 13)}` : 'not started'}>
      <div className="flex flex-col gap-5 md:flex-row md:items-start">
        <div className="min-w-0 flex-1">
          {run.sequence.length === 0 ? (
            <p className="max-w-md text-[14px] leading-relaxed text-ink-mute">
              The agent issues challenges one at a time until it has head-movement, eye and tracking evidence — retrying or
              asking for confirmation when evidence is weak. Timers only run while exactly one face is in view.
            </p>
          ) : (
            <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <AnimatePresence initial={false}>
                {run.sequence.map((spec, i) => {
                  const result = run.results.find((r) => r.id === spec.id)
                  const passed = result ? (result.server?.passed ?? result.passed) : null
                  const current = i === run.index && busy && !result
                  const state = result ? (passed ? 'pass' : 'fail') : current ? 'current' : 'queued'
                  const border = { pass: 'border-pass/40', fail: 'border-fail/40', current: 'border-ember', queued: 'border-line' }[state]
                  return (
                    <motion.li key={spec.id} layout initial={{ opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.5, ease }}
                      className={`relative flex items-center gap-3 overflow-hidden rounded-lg border bg-field p-3 ${border}`} title={spec.rationale}>
                      {current && <motion.span layoutId="current-glow" className="absolute inset-0 bg-ember-soft" />}
                      <div className="relative size-11 shrink-0 rounded-md border border-line bg-panel p-1"><ChallengeGlyph type={spec.type} /></div>
                      <div className="relative min-w-0">
                        <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-mute">
                          {String(i + 1).padStart(2, '0')} · {spec.category}
                          {spec.purpose && spec.purpose !== 'required' && <span className="text-ember"> · {spec.purpose}</span>}
                        </div>
                        <div className="truncate text-[14px]">{CHALLENGE_META[spec.type].title}</div>
                        {result && (
                          <div className={`truncate font-mono text-[10.5px] ${passed ? 'text-pass' : 'text-fail'}`}>
                            {passed
                              ? `✓ ${(result.durationMs / 1000).toFixed(1)}s · q ${result.qualityScore.toFixed(2)}${result.server ? ' · server ✓' : ''}`
                              : `✕ ${result.server?.reason ?? result.failureReason}`}
                          </div>
                        )}
                      </div>
                    </motion.li>
                  )
                })}
              </AnimatePresence>
            </ol>
          )}
          {run.phase === 'complete' && run.decision && <DecisionCard d={run.decision} />}
          {run.phase === 'complete' && run.decision?.status === 'PASS_CHECKS' && proctorPhase === 'idle' && onStartMonitoring && (
            <motion.button
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4, duration: 0.5, ease }}
              onClick={onStartMonitoring}
              className="group mt-4 flex w-full items-center justify-between rounded-lg border border-pass/40 bg-pass/5 px-4 py-3 text-left transition-colors hover:bg-pass/10"
            >
              <span>
                <span className="block text-[15px] text-pass">Start exam monitoring</span>
                <span className="block text-[12.5px] text-ink-mute">Keeps watching eyes, head, presence and voices for the rest of the session</span>
              </span>
              <span className="text-pass transition-transform group-hover:translate-x-1">→</span>
            </motion.button>
          )}
          {run.phase === 'complete' && run.report && (
            <Link to="/report" className="group mt-3 inline-flex items-center gap-2 font-mono text-[12px] text-ink-dim transition-colors hover:text-ember">
              Open full session report <span className="transition-transform group-hover:translate-x-0.5">→</span>
            </Link>
          )}
        </div>

        <button
          onClick={onRun}
          disabled={!canRun || busy || !faceOk}
          className="group relative inline-flex shrink-0 items-center justify-center gap-2 overflow-hidden rounded-full bg-ember px-6 py-3 text-[14px] font-medium text-field transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-raised disabled:text-ink-mute"
        >
          {monitoring ? 'Monitoring…' : busy ? (run.phase === 'thinking' ? 'Agent thinking…' : 'Running…') : run.phase === 'complete' ? 'New session' : 'Begin verification'}
          {!busy && <span className="transition-transform group-hover:translate-x-0.5">→</span>}
        </button>
      </div>
      {canRun && !faceOk && !busy && <p className="mt-3 font-mono text-[11px] text-warn">Waiting for exactly one face in view.</p>}
    </Panel>
  )
}
