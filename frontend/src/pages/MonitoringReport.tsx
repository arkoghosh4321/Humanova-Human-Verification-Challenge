import { motion } from 'motion/react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { RetentionNote, ReviewPanel } from '../components/ReviewPanel'
import { ease, Reveal, SectionLabel } from '../components/ui'
import { EVENT_LABEL } from '../proctoring/proctorController'
import { PROCTOR_LIMITS } from '../proctoring/proctorEngine'
import type { MonitoringEvent, MonitoringEventType, MonitoringSummary } from '../services/sessionService'
import { useVerification } from '../store/verificationStore'

const STATUS = {
  CLEAN: { c: 'text-pass', icon: '✓', meaning: 'No suspicious behaviour detected' },
  WARNED: { c: 'text-warn', icon: '!', meaning: 'Warnings issued, below the review threshold' },
  FLAGGED: { c: 'text-fail', icon: '⛔', meaning: 'Flagged for human review' },
} as const

const SEV = {
  minor: { c: 'text-warn', fill: 'var(--color-warn)', label: 'Warning' },
  major: { c: 'text-fail', fill: 'var(--color-fail)', label: 'Serious' },
  ok: { c: 'text-pass', fill: 'var(--color-pass)', label: 'Passed' },
} as const
/** 0-point events (a passed live check) are shown as passes, not warnings. */
const sev = (severity: 'minor' | 'major', points: number) => (points === 0 ? SEV.ok : SEV[severity])
const icon = (severity: 'minor' | 'major', points: number) => (points === 0 ? '✓' : severity === 'major' ? '⛔' : '⚠')

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' }) : '—')
const label = (t: string) => EVENT_LABEL[t as MonitoringEventType] ?? t.replaceAll('_', ' ')

/* ───────────── Penalty points over time (step line + severity markers) ───────────── */

function PointsChart({ m }: { m: MonitoringSummary }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 800, H = 240, pl = 36, pr = 16, pt = 16, pb = 30
  const durMs = Math.max(m.duration_s * 1000, ...m.events.map((e) => e.at_ms), 1000)
  const yMax = Math.max(m.flag_points * 1.2, m.points + 2)
  const x = (ms: number) => pl + (ms / durMs) * (W - pl - pr)
  const y = (p: number) => pt + (1 - p / yMax) * (H - pt - pb)

  // Step path: flat until each event, then jump to the new running total.
  let d = `M${x(0)},${y(0)}`
  let prev = 0
  for (const e of m.events) {
    d += ` H${x(e.at_ms)} V${y(e.cumulative_points)}`
    prev = e.cumulative_points
  }
  d += ` H${x(durMs)}`
  const areaD = `${d} V${y(0)} H${x(0)} Z`

  const xTicks = Array.from({ length: 5 }, (_, i) => (durMs * i) / 4)
  const hv = hover !== null ? m.events[hover] : null

  return (
    <figure className="relative">
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-[11px] text-ink-mute">
        <span className="flex items-center gap-2"><span className="h-[2px] w-5 bg-ink" />penalty points (running total)</span>
        <span className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-warn" />⚠ warning</span>
        <span className="flex items-center gap-2"><span className="size-2.5 rounded-full bg-fail" />⛔ serious</span>
        <span className="flex items-center gap-2"><span className="w-5 border-t border-dashed border-fail" />review threshold ({m.flag_points})</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible" role="img"
        aria-label={`Penalty points rose to ${m.points} over ${clock(durMs)}; review threshold ${m.flag_points}`}>
        {/* recessive grid */}
        {[0, m.flag_points / 2, m.flag_points].map((v) => (
          <g key={v}>
            <line x1={pl} x2={W - pr} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
            <text x={pl - 8} y={y(v) + 3.5} textAnchor="end" fontSize="10" fill="var(--color-ink-mute)" fontFamily="var(--font-mono)">{Math.round(v)}</text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--color-ink-mute)" fontFamily="var(--font-mono)">{clock(t)}</text>
        ))}
        {/* review threshold */}
        <line x1={pl} x2={W - pr} y1={y(m.flag_points)} y2={y(m.flag_points)} stroke="var(--color-fail)" strokeDasharray="5 4" strokeWidth="1.2" />
        <text x={W - pr} y={y(m.flag_points) - 6} textAnchor="end" fontSize="10" fill="var(--color-ink-dim)" fontFamily="var(--font-mono)">flag for review</text>

        <motion.path d={areaD} fill="var(--color-ink)" fillOpacity="0.05" initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ duration: 1 }} />
        <motion.path d={d} fill="none" stroke="var(--color-ink)" strokeWidth="2" strokeLinejoin="round"
          initial={{ pathLength: 0 }} whileInView={{ pathLength: 1 }} viewport={{ once: true }} transition={{ duration: 1.4, ease }} />

        {hv && <line x1={x(hv.at_ms)} x2={x(hv.at_ms)} y1={pt} y2={H - pb} stroke="var(--color-line-strong)" />}
        {m.events.map((e, i) => (
          <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} className="cursor-default outline-none">
            <circle cx={x(e.at_ms)} cy={y(e.cumulative_points)} r="14" fill="transparent" />
            <circle cx={x(e.at_ms)} cy={y(e.cumulative_points)} r={hover === i ? 6.5 : 5} fill={sev(e.severity, e.points).fill} stroke="var(--color-field)" strokeWidth="2" />
          </g>
        ))}
        {prev === 0 && m.events.length === 0 && (
          <text x={(W + pl) / 2} y={y(0) - 14} textAnchor="middle" fontSize="12" fill="var(--color-ink-mute)">No events — the line stayed at zero</text>
        )}
      </svg>
      {hv && (
        <div className="pointer-events-none absolute z-10 w-60 -translate-x-1/2 rounded-lg border border-line-strong bg-raised px-3 py-2 text-[12px] shadow-xl"
          style={{ left: `${(x(hv.at_ms) / W) * 100}%`, top: `${(y(hv.cumulative_points) / H) * 100}%`, transform: 'translate(-50%, calc(-100% - 14px))' }}>
          <div className="flex justify-between font-mono text-[10.5px] text-ink-mute"><span>{clock(hv.at_ms)}</span><span>{sev(hv.severity, hv.points).label}</span></div>
          <div className="mt-0.5 text-ink">{label(hv.type)}</div>
          <div className="text-ink-dim">{hv.detail}</div>
          <div className="mt-1 font-mono text-[11px] text-ink-mute">+{hv.points} pts → {hv.cumulative_points} total</div>
        </div>
      )}
    </figure>
  )
}

/* ───────────── Breakdown by behaviour ───────────── */

function Breakdown({ m }: { m: MonitoringSummary }) {
  const rows = Object.entries(m.counts)
    .map(([type, n]) => ({ type, n, pts: n * (m.rules[type]?.points ?? 0), rulePts: m.rules[type]?.points ?? 0, sev: m.rules[type]?.severity ?? 'minor' }))
    .sort((a, b) => b.pts - a.pts)
  const max = Math.max(1, ...rows.map((r) => r.pts))
  if (!rows.length) return <p className="py-4 text-[14px] text-ink-mute">No behaviour was flagged.</p>
  return (
    <div className="divide-y divide-line border-y border-line">
      {rows.map((r) => (
        <div key={r.type} className="grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 py-3 md:grid-cols-[220px_1fr_120px]">
          <span className="text-[14px]">
            <span className={sev(r.sev, r.rulePts).c}>{icon(r.sev, r.rulePts)}</span> {label(r.type)}
          </span>
          <div className="col-span-2 h-[6px] rounded-full bg-line md:col-span-1">
            <motion.div className="h-full rounded-full bg-ink-dim" initial={{ width: 0 }} whileInView={{ width: `${(r.pts / max) * 100}%` }} viewport={{ once: true }} transition={{ duration: 0.9, ease }} />
          </div>
          <span className="row-start-1 text-right font-mono text-[12px] text-ink-dim md:row-start-auto">×{r.n} · {r.pts} pt{r.pts === 1 ? '' : 's'}</span>
        </div>
      ))}
    </div>
  )
}

/* ───────────── Event log (also the table view of the chart) ───────────── */

function EventLog({ events }: { events: MonitoringEvent[] }) {
  if (!events.length) return <p className="py-4 text-[14px] text-ink-mute">No events were recorded.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-line-strong font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-mute">
            <th className="py-2 pr-4 font-normal">Time</th>
            <th className="py-2 pr-4 font-normal">Behaviour</th>
            <th className="py-2 pr-4 font-normal">Detail</th>
            <th className="py-2 pr-4 font-normal">Severity</th>
            <th className="py-2 pr-4 text-right font-normal">Points</th>
            <th className="py-2 text-right font-normal">Total</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e, i) => (
            <tr key={i} className="border-b border-line">
              <td className="tabular py-2.5 pr-4 font-mono text-ink-dim">{clock(e.at_ms)}</td>
              <td className="py-2.5 pr-4">{label(e.type)}</td>
              <td className="py-2.5 pr-4 text-ink-mute">{e.detail}</td>
              <td className={`py-2.5 pr-4 ${sev(e.severity, e.points).c}`}>{icon(e.severity, e.points)} {sev(e.severity, e.points).label}</td>
              <td className="tabular py-2.5 pr-4 text-right font-mono">+{e.points}</td>
              <td className="tabular py-2.5 text-right font-mono text-ink-dim">{e.cumulative_points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ───────────── Rules applied ───────────── */

function RulesApplied({ m }: { m: MonitoringSummary }) {
  const L = PROCTOR_LIMITS
  const detect: Record<string, string> = {
    gaze_away: `Eyes off screen for > ${L.gazeAwayMs / 1000} s while the head faces the screen`,
    look_away: `Head turned > ${L.yawDeg}° sideways or > ${L.pitchDeg}° up/down for > ${L.lookAwayMs / 1000} s`,
    frequent_eye_movement: `${L.glancesPerWindow}+ glances away within ${L.windowMs / 1000} s`,
    frequent_head_movement: `${L.headTurnsPerWindow}+ head turns within ${L.windowMs / 1000} s`,
    no_face: `No face visible for > ${L.noFaceMs / 1000} s`,
    multiple_faces: `More than one face for > ${L.multiFaceMs / 1000} s`,
    foreign_speech: `A voice heard while the candidate's lips are still, for > ${L.foreignSpeechMs / 1000} s`,
    background_noise: `Loud non-speech sound (> ${L.noiseDb} dBFS) for > ${L.noiseMs / 1000} s`,
    spoof_suspected: `Anti-spoof score averages below ${L.spoofLow} for ${L.spoofWindowMs / 1000} s — triggers a surprise live check`,
    spot_check_failed: 'The surprise head-movement check was failed or not answered in time (checked on the server)',
    spot_check_passed: 'The surprise head-movement check was completed correctly — no penalty',
  }
  return (
    <div className="divide-y divide-line border-y border-line">
      {Object.entries(m.rules).map(([type, r]) => (
        <div key={type} className="grid gap-1 py-3 text-[13.5px] md:grid-cols-[200px_1fr_110px]">
          <span>{label(type)}</span>
          <span className="text-ink-mute">{detect[type]}</span>
          <span className={`font-mono text-[12px] md:text-right ${sev(r.severity, r.points).c}`}>{r.points === 0 ? 'no penalty' : `${r.points} pt${r.points > 1 ? 's' : ''} · ${r.severity}`}</span>
        </div>
      ))}
      <p className="py-3 text-[13px] text-ink-mute">
        Flagged when penalty points reach {m.flag_points}, when another person, another voice or a photo/screen is detected twice, or when a surprise live check is failed.
        Head and eye limits are measured relative to the candidate's own calibrated position.
      </p>
    </div>
  )
}

/* ───────────── Page ───────────── */

export default function MonitoringReport() {
  const report = useVerification((s) => s.run.report)
  const m = report?.monitoring

  if (!report || !m) {
    return (
      <div className="mx-auto grid min-h-[80vh] max-w-xl place-items-center px-5 pt-24 text-center">
        <div>
          <div className="kicker">Exam monitoring report</div>
          <h1 className="mt-4 text-4xl font-light tracking-tight">No monitoring session yet</h1>
          <p className="mt-4 text-[15px] leading-relaxed text-ink-mute">
            Pass verification, start exam monitoring, then end it from the console. The report lives only in this tab.
          </p>
          <Link to="/verify" className="mt-8 inline-flex rounded-full border border-line-strong px-6 py-3 text-[14px] transition-colors hover:border-ember hover:text-ember">
            Open console →
          </Link>
        </div>
      </div>
    )
  }

  const s = STATUS[m.status]
  const major = m.events.filter((e) => e.severity === 'major').length

  return (
    <article className="report mx-auto max-w-[1100px] px-5 pb-24 pt-28 md:px-10">
      <motion.header initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="kicker">Exam monitoring report · {report.sessionId}</div>
          <div className="no-print flex gap-2">
            <Link to="/report" className="rounded-full border border-line px-4 py-1.5 font-mono text-[11px] text-ink-dim transition-colors hover:border-line-strong hover:text-ink">
              ← verification report
            </Link>
            <button onClick={() => window.print()} className="rounded-full border border-line-strong px-4 py-1.5 font-mono text-[11px] text-ink-dim transition-colors hover:border-ember hover:text-ember">
              Print / save PDF
            </button>
          </div>
        </div>
        <h1 className={`mt-8 flex items-center gap-4 font-mono text-[clamp(2.4rem,6vw,4.6rem)] leading-none tracking-[0.02em] ${s.c}`}>
          <span className="text-[0.6em]">{s.icon}</span>{m.status}
        </h1>
        <p className="mt-3 font-serif text-2xl italic text-ink-dim">{s.meaning}</p>
        <p className="mt-8 max-w-3xl text-[16px] leading-relaxed text-ink-dim">{m.explanation}</p>
        <div className="mt-6 flex flex-wrap gap-x-8 gap-y-2 font-mono text-[11px] text-ink-mute">
          <span>started {fmtTime(m.started_at)}</span>
          <span>{m.ended_at ? `ended ${fmtTime(m.ended_at)}` : 'still running'}</span>
          {m.flagged_at && <span className="text-fail">flagged {fmtTime(m.flagged_at)}</span>}
          <span>identity verified first: {report.decision?.status ?? '—'}</span>
        </div>
      </motion.header>

      <Reveal className="mt-16 grid grid-cols-2 gap-x-8 gap-y-6 md:grid-cols-4">
        {[
          ['Duration', clock(m.duration_s * 1000), 'minutes : seconds'],
          ['Events', String(m.events.length), `${major} serious`],
          ['Penalty points', `${m.points} / ${m.flag_points}`, 'flag threshold'],
          ['Verification', report.decision?.status ?? '—', 'before monitoring'],
        ].map(([k, v, n]) => (
          <div key={k} className="border-t border-line pt-4">
            <div className="kicker">{k}</div>
            <div className="tabular mt-2 font-mono text-2xl">{v}</div>
            <div className="mt-1 text-[12px] text-ink-mute">{n}</div>
          </div>
        ))}
      </Reveal>

      {report.review && (
        <Reveal className="mt-14">
          <div className="kicker mb-3">Human review</div>
          <ReviewPanel report={report} />
        </Reveal>
      )}

      <section className="mt-20">
        <Reveal><SectionLabel index="01">Penalty points over time</SectionLabel></Reveal>
        <Reveal className="mt-6 rounded-xl border border-line bg-panel p-5"><PointsChart m={m} /></Reveal>
      </section>

      <section className="mt-20">
        <Reveal><SectionLabel index="02">Breakdown by behaviour</SectionLabel></Reveal>
        <Reveal className="mt-6"><Breakdown m={m} /></Reveal>
      </section>

      <section className="mt-20">
        <Reveal><SectionLabel index="03">Event log</SectionLabel></Reveal>
        <Reveal className="mt-6"><EventLog events={m.events} /></Reveal>
      </section>

      <section className="mt-20">
        <Reveal><SectionLabel index="04">Rules applied</SectionLabel></Reveal>
        <Reveal className="mt-6"><RulesApplied m={m} /></Reveal>
      </section>

      <Reveal className="mt-20 border-t border-line pt-6 text-[12.5px] leading-relaxed text-ink-mute">
        Scope: behaviours were detected in the candidate's browser from camera landmarks and microphone loudness; no video
        or audio was recorded or uploaded. Thresholds are uncalibrated starting points. A FLAGGED result means a person
        should review the session — it is not, by itself, evidence of cheating. <RetentionNote report={report} />
      </Reveal>
    </article>
  )
}
