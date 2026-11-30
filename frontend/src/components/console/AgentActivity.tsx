import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef } from 'react'
import { useVerification, type TraceEntry } from '../../store/verificationStore'
import { ease } from '../ui'
import { Panel } from './Instruments'

const NODES = ['observe', 'evaluate', 'analyze', 'plan', 'execute', 'decide', 'explain'] as const

const NODE_TONE: Record<string, string> = {
  observe: 'text-ink-dim border-line-strong',
  evaluate: 'text-ink-dim border-line-strong',
  analyze: 'text-warn border-warn/40',
  plan: 'text-ember border-ember/50',
  // LLM suggestion and the guard that validates it
  llm: 'text-ink border-ember/60 bg-ember-soft',
  guard: 'text-pass border-pass/40',
  execute: 'text-pass border-pass/40',
  decide: 'text-ink border-ink/40',
  explain: 'text-ink-dim border-line-strong',
  local: 'text-warn border-warn/40',
}

/** Live graph strip: lights up the nodes the most recent agent step passed through. */
function GraphStrip({ visited, thinking }: { visited: Set<string>; thinking: boolean }) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto pb-1">
      {NODES.map((n, i) => {
        const on = visited.has(n)
        return (
          <div key={n} className="flex items-center gap-1">
            <motion.span
              animate={{ opacity: on ? 1 : thinking ? [0.35, 0.8, 0.35] : 0.35 }}
              transition={thinking && !on ? { duration: 1.2, repeat: Infinity, delay: i * 0.12 } : { duration: 0.3 }}
              className={`rounded-md border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.1em] ${on ? NODE_TONE[n] : 'border-line text-ink-mute'}`}
            >
              {n}
            </motion.span>
            {i < NODES.length - 1 && <span className={`h-px w-2.5 ${on ? 'bg-line-strong' : 'bg-line'}`} />}
          </div>
        )
      })}
    </div>
  )
}

export function AgentActivity() {
  const trace = useVerification((s) => s.run.trace)
  const mode = useVerification((s) => s.run.mode)
  const steps = useVerification((s) => s.run.agentSteps)
  const thinking = useVerification((s) => s.run.phase === 'thinking')
  const listRef = useRef<HTMLDivElement>(null)

  const lastStep = trace.filter((t) => t.step === steps)
  const visited = new Set(lastStep.map((t) => t.node))
  const aiActive = trace.some((t) => t.node === 'llm')

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [trace.length])

  const grouped = trace.reduce<Record<number, TraceEntry[]>>((acc, t) => {
    ;(acc[t.step] ??= []).push(t)
    return acc
  }, {})

  return (
    <Panel
      title="Agent activity"
      aside={mode === 'server'
        ? <span className="text-pass">{aiActive ? <>agent + <span className="text-ember">AI</span></> : 'rule-based agent'} · server</span>
        : mode === 'local' ? <span className="text-warn">local fallback</span> : 'idle'}
    >
      <GraphStrip visited={visited} thinking={thinking} />
      <div ref={listRef} className="mt-3 h-[300px] space-y-4 overflow-y-auto pr-1">
        {trace.length === 0 && (
          <p className="text-[13px] leading-relaxed text-ink-mute">
            When a sequence starts, each agent step appears here: what it observed, what evidence is missing, which
            permitted action it chose and why. When AI assistance is on, an <span className="text-ember">ai</span> line shows its
            choice and a <span className="text-pass">guard</span> line shows it was validated. Neither can make the decision —
            only the policy engine can.
          </p>
        )}
        <AnimatePresence initial={false}>
          {Object.entries(grouped).map(([step, entries]) => (
            <motion.div key={step} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease }}>
              <div className="mb-1.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-mute">
                <span>step {step}</span>
                <span className="h-px flex-1 bg-line" />
              </div>
              <ul className="space-y-1">
                {entries.map((e) => (
                  <li key={e.id} className="grid grid-cols-[72px_1fr] items-start gap-2 text-[12.5px] leading-snug">
                    <span className={`justify-self-start rounded border px-1.5 py-px font-mono text-[9.5px] uppercase tracking-[0.1em] ${NODE_TONE[e.node] ?? 'text-ink-dim border-line'}`}>{e.node === 'llm' ? 'ai' : e.node}</span>
                    <span className={e.node === 'plan' ? 'text-ink' : 'text-ink-dim'}>{e.message}</span>
                  </li>
                ))}
              </ul>
            </motion.div>
          ))}
        </AnimatePresence>
        {thinking && (
          <div className="font-mono text-[11px] text-ember">
            agent reasoning<span className="animate-blink-caret">_</span>
          </div>
        )}
      </div>
    </Panel>
  )
}
