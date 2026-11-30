import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { ChallengeGlyph } from '../components/ChallengeGlyph'
import { ExplanationSource } from '../components/ExplanationSource'
import { RetentionNote, ReviewPanel } from '../components/ReviewPanel'
import { ease, Reveal, SectionLabel } from '../components/ui'
import { CHALLENGE_META, type ProvisionalStatus } from '../challenges/challengeTypes'
import { EVENT_LABEL } from '../proctoring/proctorController'
import type { ProctorEventType } from '../services/sessionService'
import { useVerification } from '../store/verificationStore'

const STATUS: Record<ProvisionalStatus, { c: string; meaning: string }> = {
  PASS_CHECKS: { c: 'text-pass', meaning: 'Required checks satisfied' },
  RETRY: { c: 'text-warn', meaning: 'Another attempt is appropriate' },
  INCONCLUSIVE: { c: 'text-warn', meaning: 'Evidence is insufficient' },
  ESCALATE: { c: 'text-fail', meaning: 'Human review or another verification method needed' },
}

const OUTCOME_C = { pass: 'text-pass', warn: 'text-warn', fail: 'text-fail', skip: 'text-ink-mute' } as const

const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' }) : '—')

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="border-t border-line pt-4">
      <div className="kicker">{label}</div>
      <div className="tabular mt-2 font-mono text-2xl">{value}</div>
      {note && <div className="mt-1 text-[12px] text-ink-mute">{note}</div>}
    </div>
  )
}

export default function Report() {
  const report = useVerification((s) => s.run.report)
  const localDecision = useVerification((s) => s.run.decision)

  if (!report?.decision) {
    return (
      <div className="mx-auto grid min-h-[80vh] max-w-xl place-items-center px-5 pt-24 text-center">
        <div>
          <div className="kicker">Report</div>
          <h1 className="mt-4 text-4xl font-light tracking-tight">No server report yet</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-mute">
            {localDecision?.source === 'local'
              ? 'The last session ran offline with local rules, so there is no server-validated report.'
              : 'Complete a verification session in the console. Reports live only in this tab — nothing is stored in the browser.'}
          </p>
          <Link to="/verify" className="mt-8 inline-flex rounded-full border border-line-strong px-6 py-3 text-[14px] transition-colors hover:border-ember hover:text-ember">
            Open console →
          </Link>
        </div>
      </div>
    )
  }

  const d = report.decision
  const s = STATUS[d.status]
  const liveness = report.challenges.filter((c) => c.category !== 'analysis' && c.purpose !== 'spot_check')
  const passed = liveness.filter((c) => c.passed).length
  const multiFace = report.eventCounts['multiple_faces'] ?? 0

  return (
    <article className="report mx-auto max-w-[1100px] px-5 pb-24 pt-28 md:px-10">
      {/* ── Header ── */}
      <motion.header initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="kicker">Verification report · {report.sessionId}</div>
          <button onClick={() => window.print()} className="no-print rounded-full border border-line-strong px-4 py-1.5 font-mono text-[11px] text-ink-dim transition-colors hover:border-ember hover:text-ember">
            Print / save PDF
          </button>
        </div>
        <h1 className={`mt-8 font-mono text-[clamp(2.4rem,6vw,4.6rem)] leading-none tracking-[0.02em] ${s.c}`}>{d.status}</h1>
        <p className="mt-3 font-serif text-2xl italic text-ink-dim">{s.meaning}</p>
        <p className="mt-8 max-w-3xl text-[16px] leading-relaxed text-ink-dim">{d.explanation}</p>
        <ExplanationSource d={d} />
        <div className="mt-6 flex flex-wrap gap-x-8 gap-y-2 font-mono text-[11px] text-ink-mute">
          <span>started {fmtTime(report.createdAt)}</span>
          <span>decided {fmtTime(report.decidedAt)}</span>
          <span>policy {d.policyVersion}</span>
          <span>decided by deterministic policy engine</span>
        </div>
      </motion.header>

      {/* ── Key metrics ── */}
      <Reveal className="mt-16 grid grid-cols-2 gap-x-8 gap-y-6 md:grid-cols-4">
        <Metric label="Liveness challenges" value={`${passed} / ${liveness.length}`} note="satisfied (server-validated)" />
        <Metric label="Anti-spoof attack score" value={d.spoof ? d.spoof.attackScore.toFixed(2) : '—'} note={d.spoof ? `${d.spoof.frames} frames · threshold 0.50 · advisory` : 'no frames analysed'} />
        <Metric label="Multiple-face events" value={String(multiFace)} note="client-reported" />
        <Metric label="Risk score" value={d.riskScore !== null ? `${d.riskScore.toFixed(0)}` : '—'} note="display only · not used to decide" />
      </Reveal>

      {/* ── Human review ── */}
      {report.review && (
        <Reveal className="mt-14">
          <div className="kicker mb-3">Human review</div>
          <ReviewPanel report={report} />
        </Reveal>
      )}

      {/* ── Policy rules ── */}
      <section className="mt-20">
        <Reveal><SectionLabel index="01">Policy evaluation</SectionLabel></Reveal>
        <div className="mt-6 divide-y divide-line border-y border-line">
          {d.rules.map((r, i) => (
            <Reveal key={r.rule} delay={i * 0.05} className="grid gap-2 py-4 md:grid-cols-[90px_200px_1fr]">
              <span className={`font-mono text-[12px] uppercase ${OUTCOME_C[r.outcome]}`}>{r.outcome}</span>
              <span className="text-[14px]">{r.rule} · {r.title}</span>
              <span className="text-[14px] text-ink-mute">{r.detail}</span>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ── Challenge timeline ── */}
      <section className="mt-20">
        <Reveal><SectionLabel index="02">Challenge timeline</SectionLabel></Reveal>
        <ol className="mt-6 space-y-3">
          {report.challenges.map((c, i) => {
            const tone = c.passed === null ? 'border-line' : c.passed ? 'border-pass/40' : 'border-fail/40'
            return (
              <Reveal key={c.sequence_number} delay={i * 0.04}>
                <li className={`grid gap-4 rounded-xl border bg-panel p-4 md:grid-cols-[56px_1fr_auto] ${tone}`}>
                  <div className="size-14 rounded-lg border border-line bg-field p-1.5"><ChallengeGlyph type={c.type} /></div>
                  <div className="min-w-0">
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-mute">
                      #{c.sequence_number} · {c.category} · <span className={c.purpose === 'required' ? '' : 'text-ember'}>{c.purpose}</span>
                    </div>
                    <div className="mt-0.5 text-[16px]">{CHALLENGE_META[c.type]?.title ?? c.type}</div>
                    <div className="mt-1 text-[13px] text-ink-mute">Agent: {c.rationale}</div>
                    {c.failure_reason && <div className="mt-1 text-[13px] text-fail">{c.failure_reason}</div>}
                  </div>
                  <div className="grid grid-cols-3 gap-4 self-center font-mono text-[11px] md:text-right">
                    <div><div className="text-ink-mute">result</div><div className={c.passed === null ? 'text-ink-mute' : c.passed ? 'text-pass' : 'text-fail'}>{c.passed === null ? c.status : c.passed ? 'satisfied' : 'failed'}</div></div>
                    <div><div className="text-ink-mute">time · quality</div><div className="text-ink-dim">{c.duration_ms !== null ? `${(c.duration_ms / 1000).toFixed(1)}s` : '—'} · {c.quality_score?.toFixed(2) ?? '—'}</div></div>
                    <div><div className="text-ink-mute">P(real)</div><div className="text-ink-dim">{c.spoof ? `${c.spoof.mean_real.toFixed(2)} · ${c.spoof.frames}f` : '—'}</div></div>
                  </div>
                </li>
              </Reveal>
            )
          })}
        </ol>
      </section>

      {/* ── Continuous monitoring ── */}
      {report.monitoring && (
        <section className="mt-20">
          <Reveal><SectionLabel index="03">Exam monitoring</SectionLabel></Reveal>
          <Reveal className="mt-6 grid gap-6 md:grid-cols-[260px_1fr]">
            <div>
              <div className={`font-mono text-3xl ${report.monitoring.status === 'FLAGGED' ? 'text-fail' : report.monitoring.status === 'WARNED' ? 'text-warn' : 'text-pass'}`}>
                {report.monitoring.status}
              </div>
              <div className="mt-2 space-y-1 font-mono text-[12px] text-ink-mute">
                <div>duration {Math.floor(report.monitoring.duration_s / 60)}m {report.monitoring.duration_s % 60}s</div>
                <div>penalty points {report.monitoring.points} / {report.monitoring.flag_points}</div>
                {report.monitoring.flagged_at && <div className="text-fail">flagged {fmtTime(report.monitoring.flagged_at)}</div>}
                <div>{report.monitoring.state === 'ended' ? 'ended' : 'still running'}</div>
              </div>
              <Link to="/report/monitoring" className="no-print mt-4 inline-flex font-mono text-[12px] text-ink-dim transition-colors hover:text-ember">
                Open monitoring report →
              </Link>
            </div>
            <div className="divide-y divide-line border-y border-line">
              {Object.keys(report.monitoring.counts).length === 0 ? (
                <p className="py-4 text-[14px] text-ink-mute">No suspicious behaviour was detected during monitoring.</p>
              ) : (
                Object.entries(report.monitoring.counts).sort((a, b) => b[1] - a[1]).map(([type, n]) => (
                  <div key={type} className="flex items-center justify-between py-3 text-[14px]">
                    <span>{EVENT_LABEL[type as ProctorEventType] ?? type}</span>
                    <span className="font-mono text-ink-dim">× {n}</span>
                  </div>
                ))
              )}
            </div>
          </Reveal>
        </section>
      )}

      {/* ── Audit events ── */}
      <section className="mt-20">
        <Reveal><SectionLabel index={report.monitoring ? '04' : '03'}>Audit events</SectionLabel></Reveal>
        <Reveal className="mt-6 flex flex-wrap gap-2">
          {Object.entries(report.eventCounts).sort().map(([k, v]) => (
            <span key={k} className="rounded-full border border-line px-3 py-1.5 font-mono text-[11px] text-ink-dim">
              {k.replaceAll('_', ' ')} <span className="text-ink">{v}</span>
            </span>
          ))}
        </Reveal>
      </section>

      {/* ── Scope ── */}
      <Reveal className="mt-20 border-t border-line pt-6 text-[12.5px] leading-relaxed text-ink-mute">
        Scope: this report assesses liveness and presentation-attack evidence for one camera session. It does not establish
        legal identity and has not been evaluated against deepfake or camera-injection attacks. Anti-spoof thresholds are not
        yet calibrated for this capture pipeline. Camera frames were processed on the participant's device; only the
        summaries listed above reached the server. <RetentionNote report={report} />
      </Reveal>
    </article>
  )
}
