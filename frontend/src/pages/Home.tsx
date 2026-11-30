import { motion, useScroll, useTransform } from 'motion/react'
import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { ChallengeGlyph } from '../components/ChallengeGlyph'
import { PresenceOrb } from '../components/PresenceOrb'
import { ease, MaskLine, Reveal, SectionLabel } from '../components/ui'

/* ───────────────────────────── Hero ───────────────────────────── */

function Hero() {
  const ref = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] })
  const orbY = useTransform(scrollYProgress, [0, 1], [0, 160])
  const orbOpacity = useTransform(scrollYProgress, [0, 0.8], [1, 0])

  return (
    <section ref={ref} className="relative min-h-[100svh] overflow-hidden pt-28">
      <div className="grid-field pointer-events-none absolute inset-0" />
      <div className="relative mx-auto grid max-w-[1400px] items-center gap-10 px-5 md:px-10 lg:grid-cols-[1.15fr_1fr]">
        <div>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2, duration: 1 }} className="kicker mb-8 flex items-center gap-3">
            <span className="size-1.5 rounded-full bg-ember" />
            Adaptive liveness &amp; presentation-attack detection
          </motion.div>

          <h1 className="text-[clamp(2.8rem,7.2vw,6.6rem)] font-light leading-[0.94] tracking-[-0.045em]">
            <MaskLine text="Proof of" delay={0.25} />{' '}
            <span className="font-serif italic tracking-[-0.02em] text-ember">
              <MaskLine text="presence," delay={0.4} />
            </span>
            <br />
            <MaskLine text="not just a face." delay={0.55} className="text-ink-dim" />
          </h1>

          <motion.p initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1, duration: 0.9, ease }}
            className="mt-8 max-w-[34rem] text-[17px] leading-relaxed text-ink-dim">
            HumanGuard issues unpredictable challenges, watches how a face responds, and lets a bounded agent decide what
            evidence to collect next — while every camera frame stays on the device.
          </motion.p>

          <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.15, duration: 0.9, ease }}
            className="mt-10 flex flex-wrap items-center gap-4">
            <Link to="/verify" className="group inline-flex items-center gap-3 rounded-full bg-ink px-6 py-3.5 text-[14px] font-medium text-field transition-transform hover:scale-[1.02]">
              Open verification console
              <span className="grid size-6 place-items-center rounded-full bg-field text-ink transition-transform duration-500 group-hover:rotate-[-45deg]">→</span>
            </Link>
            <a href="#architecture" className="px-2 py-3 text-[14px] text-ink-dim underline decoration-line-strong underline-offset-[6px] transition-colors hover:text-ink hover:decoration-ember">
              Read the architecture
            </a>
          </motion.div>
        </div>

        <motion.div style={{ y: orbY, opacity: orbOpacity }} initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1.6, ease, delay: 0.3 }} className="relative mx-auto w-full max-w-[560px]">
          <PresenceOrb />
          <HudLabel className="left-0 top-[14%]" k="landmarks" v="478 · 3D" />
          <HudLabel className="right-0 top-[30%]" k="blendshapes" v="52 channels" />
          <HudLabel className="bottom-[16%] left-[4%]" k="inference" v="on-device" />
        </motion.div>
      </div>

      <Marquee />
    </section>
  )
}

function HudLabel({ k, v, className }: { k: string; v: string; className: string }) {
  return (
    <motion.div initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 1.6, duration: 0.8 }}
      className={`absolute rounded-md border border-line bg-field/70 px-3 py-2 font-mono text-[10.5px] backdrop-blur ${className}`}>
      <div className="uppercase tracking-[0.14em] text-ink-mute">{k}</div>
      <div className="text-ink">{v}</div>
    </motion.div>
  )
}

function Marquee() {
  const items = ['MediaPipe Face Landmarker', 'Head-pose geometry', 'Blink hysteresis', 'Gaze correlation', 'LangGraph orchestration', 'Deterministic policy engine', 'ONNX Runtime Web', 'Session nonces', 'Explainable reports']
  const row = [...items, ...items]
  return (
    <div className="relative mt-20 border-y border-line py-5 [mask-image:linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]">
      <div className="flex w-max animate-marquee gap-12 whitespace-nowrap font-mono text-[12px] uppercase tracking-[0.14em] text-ink-mute">
        {row.map((t, i) => (
          <span key={i} className="flex items-center gap-12">
            {t}
            <span className="text-ember">✦</span>
          </span>
        ))}
      </div>
    </div>
  )
}

/* ─────────────────────── Three intelligence layers ─────────────────────── */

const LAYERS = [
  { n: '01', name: 'Perception', q: 'What is happening in front of the camera?', body: 'Landmarks, head pose, blink dynamics, expression and capture quality — computed in the browser, frame by frame.', tech: 'MediaPipe · Canvas · TypeScript' },
  { n: '02', name: 'Agency', q: 'What should the system do next?', body: 'A bounded, stateful agent reads the evidence, spots what is missing and picks the next permitted challenge or analysis — within a fixed retry budget.', tech: 'LangGraph · Python · Pydantic' },
  { n: '03', name: 'Judgement', q: 'What does the evidence justify?', body: 'Deterministic policy rules make the call. A failed mandatory check is never averaged away by unrelated passes. The LLM is never the authority.', tech: 'Policy engine · Audit trail' },
]

function Layers() {
  return (
    <section id="architecture" className="relative mx-auto max-w-[1400px] scroll-mt-20 px-5 py-32 md:px-10">
      <Reveal><SectionLabel index="01">Architecture</SectionLabel></Reveal>
      <Reveal delay={0.05}>
        <h2 className="mt-6 max-w-4xl text-[clamp(2rem,4.4vw,3.8rem)] font-light leading-[1.02] tracking-[-0.035em]">
          Three layers that <span className="font-serif italic text-ember">never</span> blur into one.
        </h2>
      </Reveal>

      <div className="mt-20 grid border-t border-line md:grid-cols-3">
        {LAYERS.map((l, i) => (
          <Reveal key={l.n} delay={i * 0.1} className="group relative border-b border-line py-10 md:border-b-0 md:border-r md:px-8 md:first:pl-0 md:last:border-r-0">
            <motion.div className="absolute left-0 top-0 h-px bg-ember md:left-8 md:group-first:left-0" initial={{ width: 0 }} whileInView={{ width: 48 }} viewport={{ once: true }} transition={{ delay: 0.4 + i * 0.15, duration: 0.8, ease }} />
            <div className="flex items-baseline justify-between">
              <span className="font-mono text-[12px] text-ink-mute">{l.n}</span>
              <span className="font-mono text-[11px] text-ink-mute transition-colors group-hover:text-ember">{l.tech}</span>
            </div>
            <h3 className="mt-10 text-3xl font-light tracking-tight">{l.name}</h3>
            <p className="mt-3 font-serif text-[22px] italic leading-snug text-ink-dim">{l.q}</p>
            <p className="mt-6 text-[15px] leading-relaxed text-ink-mute transition-colors group-hover:text-ink-dim">{l.body}</p>
          </Reveal>
        ))}
      </div>
    </section>
  )
}

/* ───────────────────────── Session flow (scroll-linked) ───────────────────────── */

const FLOW = [
  ['Session initialisation', 'Server issues a session ID, a random nonce, an expiry and the policy for this session.'],
  ['Camera initialisation', 'The browser requests camera permission and begins local frame processing.'],
  ['Initial face analysis', 'Visibility, landmark tracking and capture quality are checked before anything is asked.'],
  ['Agent planning', 'The orchestrator reads session state and selects a permitted challenge.'],
  ['Challenge execution', 'The instruction is shown; the response is measured against a per-challenge baseline.'],
  ['Evidence generation', 'Only compact summaries are produced — never raw frames.'],
  ['Anti-spoofing inference', 'An on-device model scores sampled face frames for print and replay artefacts.'],
  ['Agent adapts', 'Weak or missing evidence triggers another challenge or analysis, within budget.'],
  ['Final decision', 'The backend validates event integrity and runs the deterministic policy.'],
  ['Report', 'Status plus the specific reasons behind it — explainable by construction.'],
] as const

function Flow() {
  const ref = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 70%', 'end 60%'] })
  const scaleY = useTransform(scrollYProgress, [0, 1], [0, 1])

  return (
    <section className="relative border-t border-line">
      <div className="mx-auto grid max-w-[1400px] gap-16 px-5 py-32 md:px-10 lg:grid-cols-[0.9fr_1.1fr]">
        <div className="lg:sticky lg:top-32 lg:self-start">
          <Reveal><SectionLabel index="02">Session lifecycle</SectionLabel></Reveal>
          <Reveal delay={0.05}>
            <h2 className="mt-6 text-[clamp(2rem,4vw,3.4rem)] font-light leading-[1.04] tracking-[-0.035em]">
              Ten steps from <span className="font-serif italic">hello</span> to an explainable verdict.
            </h2>
          </Reveal>
          <Reveal delay={0.1}>
            <p className="mt-6 max-w-md text-[15px] leading-relaxed text-ink-mute">
              Traced through a remote interview: the candidate opens a link, the system does the rest, and a reviewer
              receives a status with reasons attached.
            </p>
          </Reveal>
        </div>

        <div ref={ref} className="relative pl-10">
          <div className="absolute bottom-0 left-[7px] top-0 w-px bg-line" />
          <motion.div style={{ scaleY }} className="absolute bottom-0 left-[7px] top-0 w-px origin-top bg-ember" />
          {FLOW.map(([title, body], i) => (
            <Reveal key={title} className="relative pb-12 last:pb-0">
              <span className="absolute -left-10 top-1.5 grid size-[15px] place-items-center rounded-full border border-line-strong bg-field">
                <span className="size-[5px] rounded-full bg-ink-dim" />
              </span>
              <div className="font-mono text-[11px] text-ember">{String(i + 1).padStart(2, '0')}</div>
              <h3 className="mt-1 text-xl tracking-tight">{title}</h3>
              <p className="mt-2 max-w-lg text-[15px] leading-relaxed text-ink-mute">{body}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────── Privacy boundary diagram ───────────────────────── */

function Privacy() {
  return (
    <section className="relative overflow-hidden border-t border-line bg-panel">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <Reveal><SectionLabel index="03">Privacy boundary</SectionLabel></Reveal>
        <div className="mt-6 grid gap-12 lg:grid-cols-[1fr_1.3fr] lg:items-end">
          <Reveal delay={0.05}>
            <h2 className="text-[clamp(2rem,4vw,3.4rem)] font-light leading-[1.04] tracking-[-0.035em]">
              Video stays <span className="font-serif italic text-ember">here.</span><br />Evidence goes there.
            </h2>
          </Reveal>
          <Reveal delay={0.1}>
            <p className="max-w-xl text-[15px] leading-relaxed text-ink-mute">
              The browser turns frames into small, structured summaries. That cuts bandwidth and biometric collection.
              It does <em className="text-ink-dim">not</em> make the browser trustworthy — a modified client can lie, which is
              why the server binds every event to a nonce and treats client evidence as a claim, not a fact.
            </p>
          </Reveal>
        </div>

        <Reveal delay={0.15} className="mt-16">
          <div className="grid items-stretch gap-4 md:grid-cols-[1fr_auto_1fr]">
            <Zone title="Device" sub="browser · trusted for privacy, not integrity" items={['Camera stream', 'Face landmarks', 'Challenge validation', 'Anti-spoof inference']} tone="ember" />
            <Channel />
            <Zone title="Server" sub="FastAPI · LangGraph · policy" items={['Session + nonce', 'Agent orchestration', 'Deterministic decision', 'Audit events']} tone="ink" />
          </div>
        </Reveal>
      </div>
    </section>
  )
}

function Zone({ title, sub, items, tone }: { title: string; sub: string; items: string[]; tone: 'ember' | 'ink' }) {
  return (
    <div className="relative rounded-2xl border border-line-strong bg-field p-7">
      <div className="flex items-center justify-between">
        <span className="text-2xl font-light tracking-tight">{title}</span>
        <span className={`size-2 rounded-full ${tone === 'ember' ? 'bg-ember' : 'bg-ink'}`} />
      </div>
      <div className="kicker mt-1 normal-case tracking-normal">{sub}</div>
      <ul className="mt-8 space-y-3">
        {items.map((it) => (
          <li key={it} className="flex items-center gap-3 border-t border-line pt-3 font-mono text-[12.5px] text-ink-dim">
            <span className="text-ink-mute">—</span>{it}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Channel() {
  return (
    <div className="relative flex min-h-[180px] flex-col justify-center gap-10 px-2 md:w-[300px]">
      <div>
        <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-pass">evidence summaries</div>
        <div className="relative h-px bg-line-strong">
          {[0, 1, 2].map((i) => (
            <motion.span key={i} className="absolute -top-[3px] size-[7px] rounded-[2px] bg-pass"
              animate={{ left: ['0%', '100%'], opacity: [0, 1, 1, 0] }}
              transition={{ duration: 2.4, repeat: Infinity, delay: i * 0.8, ease: 'linear' }} />
          ))}
        </div>
      </div>
      <div>
        <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fail">raw video</div>
        <div className="relative h-px bg-line">
          <motion.span className="absolute -top-[3px] size-[7px] rounded-[2px] bg-fail"
            animate={{ left: ['0%', '46%'], opacity: [0, 1, 0] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }} />
          <span className="absolute left-1/2 top-1/2 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-fail/60 bg-field font-mono text-[11px] text-fail">×</span>
        </div>
      </div>
    </div>
  )
}

/* ───────────────────────── Challenges ───────────────────────── */

const CHALLENGES = [
  { type: 'blink_twice', title: 'Blink twice', tests: 'Eye closure and reopening inside a human-plausible window', strength: 'Low alone' },
  { type: 'turn', title: 'Head turn', tests: 'Yaw change against a per-session baseline, held briefly', strength: 'Medium' },
  { type: 'follow_dot', title: 'Follow target', tests: 'Lag-tolerant correlation between a random path and head or gaze', strength: 'Medium' },
  { type: 'smile', title: 'Smile', tests: 'Blendshape rise from baseline — a frozen smile does not count', strength: 'Low alone' },
  { type: 'look_updown', title: 'Look up / down', tests: 'Pitch change against baseline, direction-checked', strength: 'Medium' },
] as const

function Challenges() {
  return (
    <section className="relative border-t border-line">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <div className="flex flex-wrap items-end justify-between gap-8">
          <div>
            <Reveal><SectionLabel index="04">Challenge library</SectionLabel></Reveal>
            <Reveal delay={0.05}>
              <h2 className="mt-6 max-w-3xl text-[clamp(2rem,4vw,3.4rem)] font-light leading-[1.04] tracking-[-0.035em]">
                Unpredictable order. <span className="text-ink-dim">Honest about strength.</span>
              </h2>
            </Reveal>
          </div>
          <Reveal delay={0.1}>
            <p className="max-w-sm text-[14px] leading-relaxed text-ink-mute">
              A blink is easy to imitate. That is why challenges are sequenced with a cryptographic RNG and paired with
              independent anti-spoofing evidence.
            </p>
          </Reveal>
        </div>

        <div className="mt-16 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-5">
          {CHALLENGES.map((c, i) => (
            <Reveal key={c.title} delay={i * 0.06} className="group bg-field p-6 transition-colors duration-500 hover:bg-raised">
              <div className="mx-auto size-24 transition-transform duration-700 group-hover:scale-110">
                <ChallengeGlyph type={c.type} />
              </div>
              <h3 className="mt-6 text-lg tracking-tight">{c.title}</h3>
              <p className="mt-2 min-h-[66px] text-[13px] leading-relaxed text-ink-mute">{c.tests}</p>
              <div className="mt-5 flex items-center gap-2 border-t border-line pt-4 font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-mute">
                <span className={`size-1.5 rounded-full ${c.strength === 'Medium' ? 'bg-warn' : 'bg-ink-mute'}`} />
                {c.strength}
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────── Limits (what we do NOT claim) ───────────────────────── */

const LIMITS = [
  ['Not identity', 'HumanGuard assesses liveness and presentation-attack evidence. It does not establish who someone legally is.'],
  ['Not deepfake-proof', 'No such claim is made until the system has been evaluated against appropriate deepfake and injection attacks.'],
  ['Not a trusted client', 'Browser-side results can be falsified by a modified client. Server-side integrity checks are mandatory, not optional.'],
  ['Not an LLM verdict', 'Any language model only chooses among predefined actions and writes explanations. It cannot mark a session as passed.'],
  ['Anti-spoofing is advisory', 'In our pilot the model scored most genuine webcam faces as suspicious (domain shift from its training data), so it can flag a session for human review but cannot reject one on its own until calibrated.'],
] as const

function Limits() {
  return (
    <section id="limits" className="relative scroll-mt-20 border-t border-line">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <Reveal><SectionLabel index="05">Stated limits</SectionLabel></Reveal>
        <Reveal delay={0.05}>
          <h2 className="mt-6 max-w-3xl text-[clamp(2rem,4vw,3.4rem)] font-light leading-[1.04] tracking-[-0.035em]">
            What we <span className="font-serif italic text-ember">don’t</span> claim matters as much as what we do.
          </h2>
        </Reveal>
        <div className="mt-16 grid gap-x-16 md:grid-cols-2">
          {LIMITS.map(([t, b], i) => (
            <Reveal key={t} delay={i * 0.06} className="group flex gap-6 border-t border-line py-8">
              <span className="font-mono text-[12px] text-ink-mute transition-colors group-hover:text-ember">✕</span>
              <div>
                <h3 className="text-xl tracking-tight">{t}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-mute">{b}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────── Roadmap ───────────────────────── */

const MILESTONES = [
  { n: 'M1', t: 'Computer-vision prototype', d: 'Webcam, landmarks, face count, head pose, blink analysis', s: 'live' },
  { n: 'M2', t: 'Verification engine', d: 'Challenge generator, validators, FastAPI sessions', s: 'live' },
  { n: 'M3', t: 'Agentic intelligence', d: 'LangGraph state, tools, adaptive selection, decision engine', s: 'live' },
  { n: 'M4', t: 'Anti-spoofing & polish', d: 'On-device ONNX model and report are running; attack experiments and calibration pending', s: 'partial' },
] as const

function Roadmap() {
  const badge = { live: 'text-pass border-pass/40', partial: 'text-warn border-warn/40', next: 'text-ember border-ember/40', planned: 'text-ink-mute border-line-strong' }
  const label = { live: 'Running', partial: 'In progress', next: 'Next', planned: 'Planned' }
  return (
    <section className="relative border-t border-line bg-panel">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <Reveal><SectionLabel index="06">Build state</SectionLabel></Reveal>
        <div className="mt-14 grid gap-4 md:grid-cols-4">
          {MILESTONES.map((m, i) => (
            <Reveal key={m.n} delay={i * 0.08} className="rounded-2xl border border-line bg-field p-6">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[13px] text-ink-dim">{m.n}</span>
                <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] ${badge[m.s]}`}>{label[m.s]}</span>
              </div>
              <h3 className="mt-10 text-lg tracking-tight">{m.t}</h3>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-mute">{m.d}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────── Closing CTA ───────────────────────── */

function Closing() {
  return (
    <section className="relative overflow-hidden border-t border-line">
      <div className="grid-field pointer-events-none absolute inset-0 opacity-60" />
      <div className="relative mx-auto max-w-[1400px] px-5 py-40 text-center md:px-10">
        <Reveal>
          <h2 className="mx-auto max-w-4xl text-[clamp(2.4rem,6vw,5.4rem)] font-light leading-[0.98] tracking-[-0.045em]">
            Step in front of the <span className="font-serif italic text-ember">lens.</span>
          </h2>
        </Reveal>
        <Reveal delay={0.1}>
          <Link to="/verify" className="group mt-12 inline-flex items-center gap-3 rounded-full border border-line-strong px-7 py-4 text-[15px] transition-colors hover:border-ember hover:text-ember">
            Launch the console <span className="transition-transform duration-500 group-hover:translate-x-1">→</span>
          </Link>
        </Reveal>
      </div>
      <footer className="relative border-t border-line">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-4 px-5 py-8 font-mono text-[11px] uppercase tracking-[0.12em] text-ink-mute md:px-10">
          <span>HumanGuard · Project 02</span>
          <span>Frames processed on-device</span>
        </div>
      </footer>
    </section>
  )
}

export default function Home() {
  return (
    <>
      <Hero />
      <Layers />
      <Flow />
      <Privacy />
      <Challenges />
      <Limits />
      <Roadmap />
      <Closing />
    </>
  )
}
