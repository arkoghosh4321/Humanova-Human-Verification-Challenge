import { motion, type HTMLMotionProps } from 'motion/react'
import type { ReactNode } from 'react'

export const ease = [0.22, 1, 0.36, 1] as const

export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeOpacity=".2" />
        <circle cx="16" cy="16" r="9" fill="none" stroke="var(--color-ember)" strokeWidth="1.6" strokeDasharray="3.5 2.6" className="origin-center animate-[spin_12s_linear_infinite]" />
        <circle cx="16" cy="16" r="2.6" fill="currentColor" />
      </svg>
      <span className="text-[15px] font-medium tracking-tight">
        Human<span className="text-ink-dim">Guard</span>
      </span>
    </span>
  )
}

/** Fades + lifts content into view once, on scroll. */
export function Reveal({ children, delay = 0, className = '', ...rest }: { children: ReactNode; delay?: number; className?: string } & HTMLMotionProps<'div'>) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-80px' }}
      transition={{ duration: 0.9, ease, delay }}
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  )
}

/** Splits a line into words that rise in from a mask. */
export function MaskLine({ text, delay = 0, className = '' }: { text: string; delay?: number; className?: string }) {
  return (
    <span className={`inline-flex flex-wrap gap-x-[0.24em] ${className}`}>
      {text.split(' ').map((w, i) => (
        <span key={i} className="inline-block overflow-hidden pb-[0.08em] align-bottom">
          <motion.span
            className="inline-block"
            initial={{ y: '110%' }}
            animate={{ y: 0 }}
            transition={{ duration: 1, ease, delay: delay + i * 0.06 }}
          >
            {w}
          </motion.span>
        </span>
      ))}
    </span>
  )
}

export function SectionLabel({ index, children }: { index: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 kicker">
      <span className="text-ember">{index}</span>
      <span className="h-px w-8 bg-line-strong" />
      <span>{children}</span>
    </div>
  )
}

export function Dot({ tone }: { tone: 'pass' | 'warn' | 'fail' | 'ember' | 'mute' }) {
  const c = { pass: 'bg-pass', warn: 'bg-warn', fail: 'bg-fail', ember: 'bg-ember', mute: 'bg-ink-mute' }[tone]
  return (
    <span className="relative inline-flex size-2">
      {tone !== 'mute' && <span className={`absolute inset-0 animate-ping rounded-full opacity-60 ${c}`} />}
      <span className={`relative inline-flex size-2 rounded-full ${c}`} />
    </span>
  )
}
