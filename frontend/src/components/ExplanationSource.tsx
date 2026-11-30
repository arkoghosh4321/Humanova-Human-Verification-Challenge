import { useState } from 'react'
import type { Decision } from '../challenges/challengeTypes'

/** Provenance line under a decision explanation, with the deterministic version one click away. */
export function ExplanationSource({ d }: { d: Decision }) {
  const [showTemplate, setShowTemplate] = useState(false)
  if (d.source === 'local') return null
  const llm = d.explanationSource === 'llm'
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] text-ink-mute">
        <span className={`rounded border px-1.5 py-px uppercase tracking-[0.1em] ${llm ? 'border-ember/50 text-ember' : 'border-line-strong'}`}>
          {llm ? 'written by AI' : 'rule-based wording'}
        </span>
        <span>status set by the policy engine{llm ? ' — the AI only wrote the wording' : ''}</span>
        {llm && d.explanationTemplate && (
          <button onClick={() => setShowTemplate((v) => !v)} className="no-print underline decoration-line-strong underline-offset-4 hover:text-ink">
            {showTemplate ? 'hide' : 'show'} rule-based version
          </button>
        )}
      </div>
      {showTemplate && d.explanationTemplate && (
        <p className="mt-2 border-l-2 border-line-strong pl-3 text-[12.5px] leading-relaxed text-ink-mute">{d.explanationTemplate}</p>
      )}
    </div>
  )
}
