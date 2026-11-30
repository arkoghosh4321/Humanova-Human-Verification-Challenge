import { motion } from 'motion/react'
import type { ReactNode } from 'react'

export function Panel({ title, aside, children, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-panel ${className}`}>
      <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="kicker text-ink-dim">{title}</h2>
        {aside && <div className="font-mono text-[10.5px] text-ink-mute">{aside}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

export function Readout({ label, value, unit, tone = 'ink' }: { label: string; value: string; unit?: string; tone?: 'ink' | 'pass' | 'warn' | 'fail' | 'ember' }) {
  const c = { ink: 'text-ink', pass: 'text-pass', warn: 'text-warn', fail: 'text-fail', ember: 'text-ember' }[tone]
  return (
    <div>
      <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-mute">{label}</div>
      <div className={`tabular mt-1 font-mono text-[20px] leading-none ${c}`}>
        {value}
        {unit && <span className="ml-1 text-[11px] text-ink-mute">{unit}</span>}
      </div>
    </div>
  )
}

export function Meter({ label, value, display, tone }: { label: string; value: number; display: string; tone: 'pass' | 'warn' | 'fail' }) {
  const c = { pass: 'bg-pass', warn: 'bg-warn', fail: 'bg-fail' }[tone]
  return (
    <div>
      <div className="flex items-baseline justify-between font-mono text-[11px]">
        <span className="text-ink-mute">{label}</span>
        <span className="tabular text-ink-dim">{display}</span>
      </div>
      <div className="relative mt-1.5 h-[3px] overflow-hidden rounded-full bg-line">
        <motion.div className={`absolute inset-y-0 left-0 rounded-full ${c}`} animate={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} transition={{ type: 'spring', stiffness: 160, damping: 26 }} />
      </div>
    </div>
  )
}

/** Inline SVG sparkline over a fixed-length history buffer. */
export function Sparkline({ values, min, max, color = 'var(--color-ember)', threshold }: { values: number[]; min: number; max: number; color?: string; threshold?: number }) {
  const W = 200, H = 40
  const n = 90
  const y = (v: number) => H - ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * H
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i + n - values.length) / (n - 1)) * W},${y(v).toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-10 w-full overflow-visible">
      {threshold !== undefined && <line x1="0" x2={W} y1={y(threshold)} y2={y(threshold)} stroke="var(--color-line-strong)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      {values.length > 1 && <path d={d} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
    </svg>
  )
}

/**
 * Head-pose reticle. Display is mirrored like the video: when the subject turns
 * to their left (positive yaw) the marker moves left on screen.
 */
export function PoseReticle({ yaw, pitch, active }: { yaw: number; pitch: number; active: boolean }) {
  const R = 45
  const x = Math.max(-1, Math.min(1, -yaw / R))
  const y = Math.max(-1, Math.min(1, -pitch / R))
  return (
    <svg viewBox="-50 -50 100 100" className="aspect-square w-full">
      {[44, 30, 15].map((r) => <circle key={r} r={r} fill="none" stroke="var(--color-line-strong)" strokeDasharray={r === 44 ? undefined : '1.5 2.5'} />)}
      <line x1="-48" x2="48" y1="0" y2="0" stroke="var(--color-line)" />
      <line y1="-48" y2="48" x1="0" x2="0" stroke="var(--color-line)" />
      {Array.from({ length: 36 }, (_, i) => {
        const a = (i / 36) * Math.PI * 2
        return <line key={i} x1={Math.cos(a) * 44} y1={Math.sin(a) * 44} x2={Math.cos(a) * (i % 9 ? 42 : 39)} y2={Math.sin(a) * (i % 9 ? 42 : 39)} stroke="var(--color-ink-mute)" strokeWidth=".6" />
      })}
      <motion.g animate={{ x: x * 40, y: y * 40, opacity: active ? 1 : 0.25 }} transition={{ type: 'spring', stiffness: 220, damping: 24 }}>
        <circle r="6" fill="none" stroke="var(--color-ember)" strokeWidth="1.2" />
        <circle r="1.8" fill="var(--color-ember)" />
      </motion.g>
      <text x="-46" y="-40" fill="var(--color-ink-mute)" fontSize="5" fontFamily="var(--font-mono)">L</text>
      <text x="42" y="-40" fill="var(--color-ink-mute)" fontSize="5" fontFamily="var(--font-mono)">R</text>
    </svg>
  )
}
