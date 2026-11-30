import { AnimatePresence, motion } from 'motion/react'
import { CHALLENGE_META, type ProvisionalStatus } from '../../challenges/challengeTypes'
import { useVerification } from '../../store/verificationStore'
import { ChallengeGlyph } from '../ChallengeGlyph'
import { ease } from '../ui'
import { Panel } from './Instruments'

const STATUS_STYLE: Record<ProvisionalStatus, { c: string; label: string }> = {
  PASS_CHECKS: { c: 'text-pass border-pass/40 bg-pass/5', label: 'Required checks satisfied' },
  RETRY: { c: 'text-warn border-warn/40 bg-warn/5', label: 'Another attempt is appropriate' },
  INCONCLUSIVE: { c: 'text-warn border-warn/40 bg-warn/5', label: 'Evidence is insufficient' },
  ESCALATE: { c: 'text-fail border-fail/40 bg-fail/5', label: 'Human review needed' },
}

export function ChallengePanel({ onRun, canRun }: { onRun: () => void; canRun: boolean }) {
  const run = useVerification((s) => s.run)
  const faceOk = useVerification((s) => s.frame?.faceCount === 1)
  const busy = run.phase !== 'idle' && run.phase !== 'complete'

  return (
    <Panel title="Challenge sequence" aside={run.sequence.length ? `retries ${run.retriesUsed}/2` : 'not started'}>
      <div className="flex flex-col gap-5 md:flex-row md:items-start">
        <div className="flex-1">
          {run.sequence.length === 0 ? (
            <p className="max-w-md text-[14px] leading-relaxed text-ink-mute">
              Three challenges — a head movement, a double blink and a moving target — in a cryptographically random
              order. Timers only run while exactly one face is in view.
            </p>
          ) : (
            <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <AnimatePresence initial={false}>
                {run.sequence.map((spec, i) => {
                  const result = run.results.find((r) => r.id === spec.id)
                  const current = i === run.index && busy
                  const state = result ? (result.passed ? 'pass' : 'fail') : current ? 'current' : 'queued'
                  const border = { pass: 'border-pass/40', fail: 'border-fail/40', current: 'border-ember', queued: 'border-line' }[state]
                  return (
                    <motion.li key={spec.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }}
                      className={`relative flex items-center gap-3 overflow-hidden rounded-lg border bg-field p-3 ${border}`}>
                      {current && <motion.span layoutId="current-glow" className="absolute inset-0 bg-ember-soft" />}
                      <div className="relative size-11 shrink-0 rounded-md border border-line bg-panel p-1"><ChallengeGlyph type={spec.type} /></div>
                      <div className="relative min-w-0">
                        <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-mute">
                          {String(i + 1).padStart(2, '0')} · {spec.category}{i >= 3 && ' · retry'}
                        </div>
                        <div className="truncate text-[14px]">{CHALLENGE_META[spec.type].title}</div>
                        {result && (
                          <div className={`truncate font-mono text-[10.5px] ${result.passed ? 'text-pass' : 'text-fail'}`}>
                            {result.passed ? `✓ ${(result.durationMs / 1000).toFixed(1)}s · q ${result.qualityScore.toFixed(2)}` : `✕ ${result.failureReason}`}
                          </div>
                        )}
                      </div>
                    </motion.li>
                  )
                })}
              </AnimatePresence>
            </ol>
          )}

          <AnimatePresence>
            {run.phase === 'complete' && run.status && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.6, ease }}>
                <div className={`mt-4 rounded-lg border p-4 ${STATUS_STYLE[run.status].c}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-mono text-[15px] tracking-[0.08em]">{run.status}</span>
                    <span className="font-mono text-[10px] uppercase tracking-[0.14em] opacity-70">provisional · client-side rules</span>
                  </div>
                  <p className="mt-1 text-[13px] text-ink-dim">{STATUS_STYLE[run.status].label} — {run.statusReason}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <button
          onClick={onRun}
          disabled={!canRun || busy || !faceOk}
          className="group relative inline-flex shrink-0 items-center justify-center gap-2 overflow-hidden rounded-full bg-ember px-6 py-3 text-[14px] font-medium text-field transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-raised disabled:text-ink-mute"
        >
          {busy ? 'Running…' : run.phase === 'complete' ? 'Run new sequence' : 'Begin challenges'}
          {!busy && <span className="transition-transform group-hover:translate-x-0.5">→</span>}
        </button>
      </div>
      {canRun && !faceOk && !busy && <p className="mt-3 font-mono text-[11px] text-warn">Waiting for exactly one face in view.</p>}
    </Panel>
  )
}
