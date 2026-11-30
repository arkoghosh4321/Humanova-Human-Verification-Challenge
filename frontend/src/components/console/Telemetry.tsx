import { useVerification } from '../../store/verificationStore'
import { QUALITY_LIMITS } from '../../vision/qualityCheck'
import { Meter, Panel, PoseReticle, Readout, Sparkline } from './Instruments'

const fmt = (v: number | undefined | null, d = 1) => (v === undefined || v === null ? '—' : v.toFixed(d))
const signed = (v: number | undefined | null) => (v === undefined || v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}`)

export function PresencePanel() {
  const f = useVerification((s) => s.frame)
  const delegate = useVerification((s) => s.delegate)
  const count = f?.faceCount
  const tone = count === 1 ? 'pass' : count === 0 ? 'warn' : count ? 'fail' : 'ink'
  return (
    <Panel title="Presence" aside={delegate ? `${delegate} delegate` : 'offline'}>
      <div className="grid grid-cols-3 gap-4">
        <Readout label="Faces" value={count === undefined ? '—' : String(count)} tone={tone} />
        <Readout label="Inference" value={fmt(f?.latencyMs)} unit="ms" />
        <Readout label="Rate" value={f ? String(f.fps) : '—'} unit="fps" />
      </div>
    </Panel>
  )
}

export function SpoofPanel() {
  const model = useVerification((s) => s.spoofModel)
  const latest = useVerification((s) => s.spoofLatest)
  const hist = useVerification((s) => s.history.spoof)
  const recent = hist.slice(-12)
  const mean = recent.length ? recent.reduce((a, v) => a + v, 0) / recent.length : null
  const tone = mean === null ? 'ink' : mean >= 0.6 ? 'pass' : mean >= 0.5 ? 'warn' : 'fail'
  const status =
    model === 'ready' ? (mean === null ? 'awaiting frames' : mean >= 0.6 ? 'bona fide indicated' : mean >= 0.5 ? 'uncertain' : 'attack indicated')
    : model === 'loading' ? 'loading model…' : model === 'error' ? <span className="text-fail">model failed</span> : 'offline'
  return (
    <Panel title="Anti-spoofing" aside={status}>
      <div className="grid grid-cols-3 gap-3">
        <Readout label="P(real) · 3s" value={mean === null ? '—' : mean.toFixed(2)} tone={tone} />
        <Readout label="Last frame" value={latest ? latest.pReal.toFixed(2) : '—'} />
        <Readout label="Inference" value={latest ? latest.inferenceMs.toFixed(0) : '—'} unit="ms" />
      </div>
      <div className="mt-4">
        <div className="flex justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-ink-mute">
          <span>P(real) per frame · 4 Hz</span>
          <span>threshold 0.50</span>
        </div>
        <Sparkline values={hist} min={0} max={1} threshold={0.5} color={tone === 'fail' ? 'var(--color-fail)' : 'var(--color-pass)'} />
      </div>
      <p className="mt-2 font-mono text-[10px] leading-relaxed text-ink-mute">
        MiniFASNetV2-SE · INT8 · on-device · <span className="text-warn">advisory</span> — flags for review, cannot reject on its own until calibrated.
      </p>
    </Panel>
  )
}

export function QualityPanel() {
  const q = useVerification((s) => s.frame?.quality)
  const L = QUALITY_LIMITS
  const lightOk = q ? q.brightness >= L.minLuma && q.brightness <= L.maxLuma : false
  const sizeOk = q ? q.faceSize >= L.minFaceWidth && q.faceSize <= L.maxFaceWidth : false
  const centerOk = q ? q.centerOffset <= L.maxCenterOffset : false
  const overall = q?.score ?? 0
  return (
    <Panel title="Capture quality" aside={q ? `${Math.round(overall * 100)} / 100` : undefined}>
      <div className="space-y-3.5">
        <Meter label="Lighting · face luma" value={(q?.brightness ?? 0) / 255} display={q ? `${Math.round(q.brightness)}` : '—'} tone={lightOk ? 'pass' : 'warn'} />
        <Meter label="Distance · face width" value={(q?.faceSize ?? 0) / 0.7} display={q ? `${Math.round(q.faceSize * 100)}%` : '—'} tone={sizeOk ? 'pass' : 'warn'} />
        <Meter label="Centring" value={1 - (q?.centerOffset ?? 1) / 0.5} display={q ? `${Math.round(q.centerOffset * 100)}% off` : '—'} tone={centerOk ? 'pass' : 'warn'} />
        <Meter label="Composite" value={overall} display={q ? overall.toFixed(2) : '—'} tone={overall >= 0.75 ? 'pass' : overall >= 0.45 ? 'warn' : 'fail'} />
      </div>
    </Panel>
  )
}

export function PosePanel() {
  const pose = useVerification((s) => s.frame?.pose)
  const yawHist = useVerification((s) => s.history.yaw)
  return (
    <Panel title="Head pose" aside="degrees · estimated">
      <div className="grid grid-cols-[110px_1fr] items-center gap-5">
        <PoseReticle yaw={pose?.yaw ?? 0} pitch={pose?.pitch ?? 0} active={!!pose} />
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <Readout label="Yaw" value={signed(pose?.yaw)} />
            <Readout label="Pitch" value={signed(pose?.pitch)} />
            <Readout label="Roll" value={signed(pose?.roll)} />
          </div>
          <Sparkline values={yawHist} min={-45} max={45} threshold={0} />
        </div>
      </div>
    </Panel>
  )
}

export function EyesPanel() {
  const f = useVerification((s) => s.frame)
  const blinkHist = useVerification((s) => s.history.blink)
  const smileHist = useVerification((s) => s.history.smile)
  return (
    <Panel title="Eyes & expression" aside={f?.eyes?.closed ? <span className="text-ember">eyes closed</span> : 'eyes open'}>
      <div className="grid grid-cols-4 gap-3">
        <Readout label="Blinks" value={f ? String(f.blinkCount) : '—'} tone="ember" />
        <Readout label="Blink σ" value={fmt(f?.eyes?.blinkScore, 2)} />
        <Readout label="EAR" value={fmt(f?.eyes?.ear, 3)} />
        <Readout label="Smile" value={fmt(f?.smile, 2)} />
      </div>
      <div className="mt-4 space-y-1">
        <div className="flex justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-ink-mute"><span>blink score</span><span>close ≥ 0.50</span></div>
        <Sparkline values={blinkHist} min={0} max={1} threshold={0.5} />
        <div className="flex justify-between pt-2 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-mute"><span>smile score</span><span>gaze {f?.gaze ? `${signed(f.gaze.x * 100)} / ${signed(f.gaze.y * 100)}` : '—'}</span></div>
        <Sparkline values={smileHist} min={0} max={1} color="var(--color-pass)" />
      </div>
    </Panel>
  )
}
