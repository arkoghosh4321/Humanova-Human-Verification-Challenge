import { motion, useScroll, useTransform } from 'motion/react'
import { useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChallengeGlyph } from '../components/ChallengeGlyph'
import { PresenceOrb } from '../components/PresenceOrb'
import { ease, MaskLine, Reveal, SectionLabel } from '../components/ui'

const H2 = 'text-[clamp(2rem,4vw,3.4rem)] font-light leading-[1.04] tracking-[-0.035em]'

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
            Liveness verification · anti-spoofing · exam monitoring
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
            className="mt-8 max-w-[36rem] text-[17px] leading-relaxed text-ink-dim">
            HumanGuard checks that a real person is in front of the camera — with random face and voice challenges,
            texture analysis that spots photos and screens, and an agent that adapts to the evidence. Then it keeps
            watching for the rest of the exam or interview. Video and audio never leave the device.
          </motion.p>

          <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.15, duration: 0.9, ease }}
            className="mt-10 flex flex-wrap items-center gap-4">
            <Link to="/verify" className="group inline-flex items-center gap-3 rounded-full bg-ink px-6 py-3.5 text-[14px] font-medium text-field transition-transform hover:scale-[1.02]">
              Open verification console
              <span className="grid size-6 place-items-center rounded-full bg-field text-ink transition-transform duration-500 group-hover:rotate-[-45deg]">→</span>
            </Link>
            <a href="#capabilities" className="px-2 py-3 text-[14px] text-ink-dim underline decoration-line-strong underline-offset-[6px] transition-colors hover:text-ink hover:decoration-ember">
              See what it does
            </a>
          </motion.div>
        </div>

        <motion.div style={{ y: orbY, opacity: orbOpacity }} initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1.6, ease, delay: 0.3 }} className="relative mx-auto w-full max-w-[560px]">
          <PresenceOrb />
          <HudLabel className="left-0 top-[14%]" k="face points" v="478 · 3D" />
          <HudLabel className="right-0 top-[30%]" k="voice check" v="lip-synced" />
          <HudLabel className="bottom-[16%] left-[4%]" k="processing" v="on-device" />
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
  const items = ['478-point face tracking', 'Head-pose geometry', 'Blink detection', 'Gaze tracking', 'Voice + lip-sync check',
    'Photo & screen detection', 'Adaptive agent', 'Rule-based verdicts', 'Continuous exam monitoring', 'One-time challenge codes', 'Explainable reports']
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
  { n: '01', name: 'Perception', q: 'What is happening in front of the camera?', tags: 'face · voice · texture',
    body: 'Face points, head pose, blinks, gaze, voice-to-lip sync, skin-versus-screen texture and capture quality — measured in the browser, frame by frame.' },
  { n: '02', name: 'Agency', q: 'What should the system do next?', tags: 'plan · adapt · retry',
    body: 'A bounded agent reads the evidence, spots what is missing or weak, and chooses the next permitted challenge, retry or texture scan — within a fixed budget.' },
  { n: '03', name: 'Judgement', q: 'What does the evidence justify?', tags: 'rules · audit · reports',
    body: 'Five fixed rules make the call. A failed required check is never averaged away by unrelated passes, and no model is ever the authority.' },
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
              <span className="font-mono text-[11px] text-ink-mute transition-colors group-hover:text-ember">{l.tags}</span>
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

/* ───────────────────────── Capabilities ───────────────────────── */

const stroke = 'var(--color-ink-dim)'
const loop = { repeat: Infinity, ease: 'easeInOut' as const }

function AgentIcon() {
  return (
    <svg viewBox="0 0 80 80" className="size-full" aria-hidden>
      {[[20, 22], [60, 22], [40, 58]].map(([x, y], i) => (
        <motion.circle key={i} cx={x} cy={y} r="6" fill="none" stroke={stroke} strokeWidth="1.5"
          animate={{ stroke: [stroke, 'var(--color-ember)', stroke] }} transition={{ ...loop, duration: 3, delay: i }} />
      ))}
      <path d="M26 22 H54 M24 27 L37 52 M56 27 L43 52" stroke="var(--color-line-strong)" strokeWidth="1.2" fill="none" />
      <motion.circle r="3" fill="var(--color-ember)" animate={{ cx: [20, 60, 40, 20], cy: [22, 22, 58, 22] }} transition={{ ...loop, duration: 3, ease: 'linear' }} />
    </svg>
  )
}

function MonitorIcon() {
  return (
    <svg viewBox="0 0 80 80" className="size-full" aria-hidden>
      <rect x="12" y="18" width="56" height="38" rx="5" fill="none" stroke={stroke} strokeWidth="1.5" />
      <path d="M32 64 H48" stroke={stroke} strokeWidth="1.5" />
      <motion.path d="M16 40 H28 L32 30 L37 48 L42 36 L46 40 H64" fill="none" stroke="var(--color-ember)" strokeWidth="1.6" strokeLinejoin="round"
        initial={{ pathLength: 0 }} animate={{ pathLength: [0, 1, 1] }} transition={{ ...loop, duration: 2.6, times: [0, 0.7, 1] }} />
    </svg>
  )
}

function ReportIcon() {
  return (
    <svg viewBox="0 0 80 80" className="size-full" aria-hidden>
      <rect x="20" y="12" width="40" height="56" rx="4" fill="none" stroke={stroke} strokeWidth="1.5" />
      {[26, 34, 42].map((y, i) => (
        <motion.path key={y} d={`M28 ${y} H52`} stroke={i === 0 ? 'var(--color-ember)' : stroke} strokeWidth="1.5"
          initial={{ pathLength: 0 }} animate={{ pathLength: [0, 1, 1] }} transition={{ ...loop, duration: 2.4, delay: i * 0.25, times: [0, 0.5, 1] }} />
      ))}
      <path d="M28 54 l4 4 l8 -8" fill="none" stroke="var(--color-pass)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const CAPABILITIES: { title: string; body: string; icon: ReactNode }[] = [
  { title: 'Computer vision', icon: <ChallengeGlyph type="turn" />,
    body: '478 face points tracked about 30 times a second: head angle, blinks, gaze, face count and lighting — all on the user’s device.' },
  { title: 'Voice verification', icon: <ChallengeGlyph type="speak_digits" />,
    body: 'The person reads random digits aloud. It passes only when the voice and the lip movement match — a friend speaking off-camera fails.' },
  { title: 'Anti-spoofing', icon: <ChallengeGlyph type="spoof_scan" />,
    body: 'An on-device model checks image texture for the tell-tale signs of printed photos and phone or monitor screens.' },
  { title: 'Agentic intelligence', icon: <AgentIcon />,
    body: 'The agent decides what to ask next, retries with a different challenge after a failure, and asks for a closer look when unsure.' },
  { title: 'Continuous monitoring', icon: <MonitorIcon />,
    body: 'After passing, it keeps watching eyes, head, presence and voices for the whole exam or interview, and warns in real time.' },
  { title: 'Explainable reports', icon: <ReportIcon />,
    body: 'Printable verification and monitoring reports: every rule, every event and the reason behind the result.' },
]

function Capabilities() {
  return (
    <section id="capabilities" className="relative scroll-mt-20 border-t border-line">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <div className="flex flex-wrap items-end justify-between gap-8">
          <div>
            <Reveal><SectionLabel index="02">Capabilities</SectionLabel></Reveal>
            <Reveal delay={0.05}>
              <h2 className={`mt-6 max-w-3xl ${H2}`}>
                Six capabilities, <span className="font-serif italic text-ember">one</span> session.
              </h2>
            </Reveal>
          </div>
          <Reveal delay={0.1}>
            <p className="max-w-sm text-[14px] leading-relaxed text-ink-mute">
              Each one produces evidence. None of them decides alone — the rulebook weighs all of it together.
            </p>
          </Reveal>
        </div>

        <div className="mt-16 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((c, i) => (
            <Reveal key={c.title} delay={(i % 3) * 0.08} className="group relative bg-field p-8 transition-colors duration-500 hover:bg-raised">
              <div className="flex items-start justify-between">
                <div className="size-16 transition-transform duration-700 group-hover:scale-110">{c.icon}</div>
                <span className="font-mono text-[11px] text-ink-mute">{String(i + 1).padStart(2, '0')}</span>
              </div>
              <h3 className="mt-8 text-xl tracking-tight">{c.title}</h3>
              <p className="mt-3 text-[14px] leading-relaxed text-ink-mute transition-colors group-hover:text-ink-dim">{c.body}</p>
              <span className="absolute inset-x-8 bottom-0 h-px origin-left scale-x-0 bg-ember transition-transform duration-700 group-hover:scale-x-100" />
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────── Session flow (scroll-linked) ───────────────────────── */

const FLOW = [
  ['Session opens', 'The server issues a session, a short-lived key, an expiry and the rules for this session.'],
  ['Camera & microphone start', 'The browser asks permission and starts processing locally. Nothing is uploaded.'],
  ['Face check', 'Visibility, face count, lighting and distance are checked before anything is asked.'],
  ['Agent plans', 'The agent looks at what evidence is missing and picks the next permitted challenge.'],
  ['Challenges', 'Head movement, blinks, following a moving target and reading random digits aloud — in an unpredictable order.'],
  ['Evidence summaries', 'Each response becomes a few numbers, sent with a one-time code. Never images or sound.'],
  ['Photo & screen check', 'Face frames are analysed on the device for print and replay artefacts throughout.'],
  ['Agent adapts', 'A failure brings a different challenge; unclear texture evidence brings a closer scan — within budget.'],
  ['Verdict', 'The server re-checks every number and five fixed rules decide: pass, retry, inconclusive or escalate.'],
  ['Exam monitoring', 'After a pass, eyes, head, presence and voices are watched for the whole session, with live warnings.'],
  ['Reports', 'A verification report and a monitoring report, each with the reasons behind the result.'],
] as const

function Flow() {
  const ref = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 70%', 'end 60%'] })
  const scaleY = useTransform(scrollYProgress, [0, 1], [0, 1])

  return (
    <section className="relative border-t border-line">
      <div className="mx-auto grid max-w-[1400px] gap-16 px-5 py-32 md:px-10 lg:grid-cols-[0.9fr_1.1fr]">
        <div className="lg:sticky lg:top-32 lg:self-start">
          <Reveal><SectionLabel index="03">Session lifecycle</SectionLabel></Reveal>
          <Reveal delay={0.05}>
            <h2 className={`mt-6 ${H2}`}>
              From <span className="font-serif italic">hello</span> to the last minute of the exam.
            </h2>
          </Reveal>
          <Reveal delay={0.1}>
            <p className="mt-6 max-w-md text-[15px] leading-relaxed text-ink-mute">
              Traced through a remote interview: the candidate opens a link, proves they are present, and is monitored
              until the end. A reviewer receives the result with every reason attached.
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
        <Reveal><SectionLabel index="04">Privacy boundary</SectionLabel></Reveal>
        <div className="mt-6 grid gap-12 lg:grid-cols-[1fr_1.3fr] lg:items-end">
          <Reveal delay={0.05}>
            <h2 className={H2}>
              Video and audio<br />stay <span className="font-serif italic text-ember">here.</span> Evidence<br />goes there.
            </h2>
          </Reveal>
          <Reveal delay={0.1}>
            <p className="max-w-xl text-[15px] leading-relaxed text-ink-mute">
              The browser turns camera frames and microphone levels into small, structured summaries — no recordings.
              That does <em className="text-ink-dim">not</em> make the browser trustworthy: a modified client can lie, so the
              server re-checks every number, binds it to a one-time code and treats it as a claim, not a fact.
            </p>
          </Reveal>
        </div>

        <Reveal delay={0.15} className="mt-16">
          <div className="grid items-stretch gap-4 md:grid-cols-[1fr_auto_1fr]">
            <Zone title="Device" sub="trusted for privacy, not integrity"
              items={['Camera & microphone', 'Face tracking', 'Challenge checks', 'Photo & screen analysis', 'Behaviour monitoring']} tone="ember" />
            <Channel />
            <Zone title="Server" sub="session · agent · rules"
              items={['Session & one-time codes', 'Adaptive agent', 'Rule-based verdict', 'Monitoring score', 'Audit trail & reports']} tone="ink" />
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
        <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fail">raw video &amp; audio</div>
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
  { type: 'blink_twice', title: 'Blink twice', tests: 'Eyes close and reopen twice within a human-plausible time window', strength: 'Low alone' },
  { type: 'turn', title: 'Head turn', tests: 'Head angle changes from the person’s own starting position and is held briefly', strength: 'Medium' },
  { type: 'look_updown', title: 'Look up / down', tests: 'Vertical head movement in the requested direction, checked against the start', strength: 'Medium' },
  { type: 'follow_dot', title: 'Follow target', tests: 'Head or eyes track a dot moving along a random path, allowing for reaction time', strength: 'Medium' },
  { type: 'speak_digits', title: 'Speak digits', tests: 'Random digits read aloud — the voice must rise and fall with the lip movement', strength: 'Medium' },
  { type: 'spoof_scan', title: 'Texture scan', tests: 'A few seconds of stillness for a closer photo-and-screen check, when evidence is unclear', strength: 'On demand' },
] as const

function Challenges() {
  return (
    <section className="relative border-t border-line">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <div className="flex flex-wrap items-end justify-between gap-8">
          <div>
            <Reveal><SectionLabel index="05">Challenge library</SectionLabel></Reveal>
            <Reveal delay={0.05}>
              <h2 className={`mt-6 max-w-3xl ${H2}`}>
                Unpredictable order. <span className="text-ink-dim">Honest about strength.</span>
              </h2>
            </Reveal>
          </div>
          <Reveal delay={0.1}>
            <p className="max-w-sm text-[14px] leading-relaxed text-ink-mute">
              A blink is easy to imitate. That is why challenges come in a random order, the target path and digits are
              random, and every response is paired with independent photo-and-screen evidence.
            </p>
          </Reveal>
        </div>

        <div className="mt-16 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {CHALLENGES.map((c, i) => (
            <Reveal key={c.title} delay={(i % 3) * 0.06} className="group bg-field p-6 transition-colors duration-500 hover:bg-raised">
              <div className="mx-auto size-24 transition-transform duration-700 group-hover:scale-110">
                <ChallengeGlyph type={c.type} />
              </div>
              <h3 className="mt-6 text-lg tracking-tight">{c.title}</h3>
              <p className="mt-2 min-h-[44px] text-[13px] leading-relaxed text-ink-mute">{c.tests}</p>
              <div className="mt-5 flex items-center gap-2 border-t border-line pt-4 font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-mute">
                <span className={`size-1.5 rounded-full ${c.strength === 'Medium' ? 'bg-warn' : c.strength === 'On demand' ? 'bg-ember' : 'bg-ink-mute'}`} />
                {c.strength}
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────── Exam monitoring ───────────────────────── */

const BEHAVIOURS = [
  ['Eyes off screen', 'gaze away for more than 2 s', 1],
  ['Looking away', 'head turned more than 25°', 1],
  ['Background noise', 'loud sound that isn’t the candidate', 1],
  ['Left the frame', 'no face for more than 2 s', 2],
  ['Frequent head movement', '4+ head turns in a minute', 3],
  ['Eye signalling', '6+ glances away in a minute', 3],
  ['Another person', 'a second face in view', 4],
  ['Another voice', 'speech while the lips are still', 4],
  ['Photo or screen', 'camera image looks fake — triggers a surprise live check', 4],
  ['Failed live check', 'surprise head turn missed or ignored', 6],
] as const

const STAGES = [
  { s: 'CLEAN', c: 'text-pass border-pass/40', d: 'No suspicious behaviour' },
  { s: 'WARNED', c: 'text-warn border-warn/40', d: 'Warnings shown on screen' },
  { s: 'FLAGGED', c: 'text-fail border-fail/50', d: '12 points or repeated serious events — human review' },
] as const

function Monitoring() {
  return (
    <section id="monitoring" className="relative scroll-mt-20 overflow-hidden border-t border-line bg-panel">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <Reveal><SectionLabel index="06">Exam monitoring</SectionLabel></Reveal>
        <div className="mt-6 grid gap-16 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <Reveal delay={0.05}>
              <h2 className={H2}>
                Passing is the <span className="font-serif italic text-ember">start</span>, not the end.
              </h2>
            </Reveal>
            <Reveal delay={0.1}>
              <p className="mt-6 max-w-md text-[15px] leading-relaxed text-ink-mute">
                Once a candidate is verified, HumanGuard stays on watch for the whole exam or interview. Each behaviour has
                to persist before it counts — a blink, a quick glance or a cough never triggers a warning. If the camera image starts
                to look like a photo or a video, the candidate gets a surprise live check — a random head turn they must
                do within seconds. The candidate is warned immediately; the server keeps the score.
              </p>
            </Reveal>

            <Reveal delay={0.15} className="mt-12 space-y-3">
              {STAGES.map((st) => (
                <div key={st.s} className="flex items-center gap-4">
                  <span className={`w-[104px] rounded-full border px-3 py-1.5 text-center font-mono text-[11.5px] tracking-[0.08em] ${st.c}`}>{st.s}</span>
                  <span className="h-px w-6 bg-line-strong" />
                  <span className="text-[14px] text-ink-dim">{st.d}</span>
                </div>
              ))}
            </Reveal>
          </div>

          <Reveal delay={0.1}>
            <div className="overflow-hidden rounded-2xl border border-line-strong bg-field">
              <div className="flex items-center justify-between border-b border-line px-5 py-3 font-mono text-[10.5px] uppercase tracking-[0.14em] text-ink-mute">
                <span>behaviour</span>
                <span>penalty points</span>
              </div>
              {BEHAVIOURS.map(([name, rule, pts], i) => (
                <motion.div key={name} initial={{ opacity: 0, x: 12 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
                  transition={{ delay: 0.1 + i * 0.06, duration: 0.6, ease }}
                  className="grid grid-cols-[1fr_auto] items-center gap-4 border-b border-line px-5 py-3.5 last:border-b-0">
                  <div>
                    <div className="text-[14.5px]">
                      <span className={pts >= 3 ? 'text-fail' : 'text-warn'}>{pts >= 3 ? '⛔' : '⚠'}</span> {name}
                    </div>
                    <div className="mt-0.5 text-[12.5px] text-ink-mute">{rule}</div>
                  </div>
                  <div className="flex items-center gap-1" aria-label={`${pts} points`}>
                    {Array.from({ length: 6 }, (_, k) => (
                      <span key={k} className={`h-3 w-1.5 rounded-sm ${k < pts ? (pts >= 3 ? 'bg-fail' : 'bg-warn') : 'bg-line'}`} />
                    ))}
                    <span className="ml-2 w-5 text-right font-mono text-[12px] text-ink-dim">{pts}</span>
                  </div>
                </motion.div>
              ))}
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────── Limits (what we do NOT claim) ───────────────────────── */

const LIMITS = [
  ['Not identity', 'HumanGuard checks that a live person is present. It does not establish who someone legally is.'],
  ['Not deepfake-proof', 'No such claim is made until the system has been evaluated against deepfake and camera-injection attacks.'],
  ['Not a trusted client', 'A modified browser can falsify its results. The server re-checks every number and treats client evidence as a claim.'],
  ['Rules decide, not models', 'Every verdict comes from fixed, auditable rules. Models supply evidence and suggestions; none can pass or reject a session.'],
  ['Anti-spoofing is advisory', 'In our pilot test the photo-and-screen model flagged most genuine webcam faces, so it can send a session for human review but cannot reject one on its own until it is calibrated.'],
  ['A flag is not proof', 'A flagged exam means a person should review it, not that the candidate cheated. Audio is measured as loudness only, so whispers or earpieces may go unnoticed.'],
] as const

function Limits() {
  return (
    <section id="limits" className="relative scroll-mt-20 border-t border-line">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <Reveal><SectionLabel index="07">Stated limits</SectionLabel></Reveal>
        <Reveal delay={0.05}>
          <h2 className={`mt-6 max-w-3xl ${H2}`}>
            What we <span className="font-serif italic text-ember">don’t</span> claim matters as much as what we do.
          </h2>
        </Reveal>
        <div className="mt-16 grid gap-x-16 md:grid-cols-2">
          {LIMITS.map(([t, b], i) => (
            <Reveal key={t} delay={(i % 2) * 0.06} className="group flex gap-6 border-t border-line py-8">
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

/* ───────────────────────── Build state ───────────────────────── */

const MILESTONES = [
  { n: 'M1', t: 'Computer vision', d: 'Camera, 478-point face tracking, face count, head pose, blinks and gaze', s: 'live' },
  { n: 'M2', t: 'Verification engine', d: 'Random challenges including the spoken-digits voice check, server sessions and one-time codes', s: 'live' },
  { n: 'M3', t: 'Agentic intelligence', d: 'Adaptive agent with retries, confirmations and texture scans; rule-based verdicts', s: 'live' },
  { n: 'M4', t: 'Anti-spoofing & reports', d: 'On-device photo and screen detection, printable verification reports', s: 'live' },
  { n: 'M5', t: 'Exam monitoring', d: 'Eyes, head, presence and voice watched for the whole session, with a monitoring report', s: 'live' },
  { n: 'Next', t: 'Calibration & launch', d: 'Measure accuracy on recorded attacks, tune thresholds, and put HumanGuard online', s: 'next' },
] as const

function Roadmap() {
  const badge = { live: 'text-pass border-pass/40', next: 'text-ember border-ember/40' }
  const label = { live: 'Running', next: 'Next' }
  return (
    <section className="relative border-t border-line bg-panel">
      <div className="mx-auto max-w-[1400px] px-5 py-32 md:px-10">
        <Reveal><SectionLabel index="08">Build state</SectionLabel></Reveal>
        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {MILESTONES.map((m, i) => (
            <Reveal key={m.n} delay={(i % 3) * 0.08} className={`rounded-2xl border bg-field p-6 ${m.s === 'next' ? 'border-dashed border-line-strong' : 'border-line'}`}>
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
          <span>Video and audio processed on-device</span>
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
      <Capabilities />
      <Flow />
      <Privacy />
      <Challenges />
      <Monitoring />
      <Limits />
      <Roadmap />
      <Closing />
    </>
  )
}
