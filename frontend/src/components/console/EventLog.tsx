import { AnimatePresence, motion } from 'motion/react'
import { useVerification, type LogLevel } from '../../store/verificationStore'
import { Panel } from './Instruments'

const TONE: Record<LogLevel, string> = {
  info: 'text-ink-dim',
  pass: 'text-pass',
  warn: 'text-warn',
  fail: 'text-fail',
  agent: 'text-ember',
}

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function EventLog() {
  const events = useVerification((s) => s.events)
  return (
    <Panel title="Event stream" aside={`${events.length} events`} className="flex min-h-0 flex-col">
      <div className="h-[300px] overflow-y-auto pr-1 [mask-image:linear-gradient(to_bottom,black_85%,transparent)]">
        {events.length === 0 && <p className="font-mono text-[12px] text-ink-mute">Awaiting session activity<span className="animate-blink-caret">_</span></p>}
        <ul className="space-y-1.5">
          <AnimatePresence initial={false}>
            {events.map((e) => (
              <motion.li key={e.id} layout initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.3 }}
                className="grid grid-cols-[58px_64px_1fr] gap-2 font-mono text-[11.5px] leading-snug">
                <span className="tabular text-ink-mute">{time(e.t)}</span>
                <span className="uppercase tracking-[0.08em] text-ink-mute">{e.source}</span>
                <span className={TONE[e.level]}>{e.message}</span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </div>
    </Panel>
  )
}
