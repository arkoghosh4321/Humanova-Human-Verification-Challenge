import { create } from 'zustand'
import type { ChallengeResult, ChallengeSpec, Decision, TraceStep } from '../challenges/challengeTypes'
import { randomId } from '../challenges/random'
import type { AudioState } from '../audio/audioMonitor'
import type { ProctorEvent, ProctorLive } from '../proctoring/proctorEngine'
import type { MonitoringEventType, ProctorStatus, SessionReport } from '../services/sessionService'
import type { Delegate } from '../vision/faceLandmarker'
import type { SpoofSample } from '../vision/spoofInference'
import type { FrameAnalysis } from '../vision/types'

export type CameraState = 'idle' | 'requesting' | 'live' | 'error'
export type ModelState = 'idle' | 'loading' | 'ready' | 'error'
export type RunPhase = 'idle' | 'thinking' | 'countdown' | 'active' | 'paused' | 'review' | 'complete'

export interface TraceEntry extends TraceStep {
  id: string
  /** Which agent invocation produced this line. */
  step: number
  t: number
}

export type LogLevel = 'info' | 'pass' | 'warn' | 'fail' | 'agent'
export interface LogEvent {
  id: string
  t: number
  level: LogLevel
  source: 'vision' | 'challenge' | 'session' | 'policy'
  message: string
}

export interface RunState {
  phase: RunPhase
  mode: 'server' | 'local' | null
  sessionId: string | null
  sequence: ChallengeSpec[]
  index: number
  results: ChallengeResult[]
  progress: number
  countdown: number
  pausedReason: string | null
  decision: Decision | null
  report: SessionReport | null
  trace: TraceEntry[]
  agentSteps: number
}

export interface ProctorEventEntry extends Omit<ProctorEvent, 'type'> {
  /** Detected behaviours plus live-check outcomes. */
  type: MonitoringEventType
  t: number
}

export interface ProctorState {
  phase: 'idle' | 'calibrating' | 'running' | 'ended'
  mode: 'server' | 'local' | null
  startedAt: number | null
  status: ProctorStatus
  points: number
  flagPoints: number
  counts: Record<string, number>
  events: ProctorEventEntry[]
  warning: { id: string; message: string; severity: 'minor' | 'major' | 'ok'; flagged: boolean } | null
  live: ProctorLive | null
  /** Surprise live check in progress (after a suspected photo/screen). */
  spotCheck: { spec: ChallengeSpec; progress: number; remainingMs: number } | null
}

export const initialProctor: ProctorState = {
  phase: 'idle',
  mode: null,
  startedAt: null,
  status: 'CLEAN',
  points: 0,
  flagPoints: 12,
  counts: {},
  events: [],
  warning: null,
  live: null,
  spotCheck: null,
}

const HISTORY = 90
export interface SignalHistory {
  blink: number[]
  yaw: number[]
  pitch: number[]
  smile: number[]
  spoof: number[]
}

interface VerificationStore {
  sessionId: string
  startedAt: number
  camera: CameraState
  cameraError: string | null
  model: ModelState
  delegate: Delegate | null
  spoofModel: ModelState
  spoofLatest: SpoofSample | null
  audio: AudioState
  proctor: ProctorState
  frame: FrameAnalysis | null
  history: SignalHistory
  showMesh: boolean
  run: RunState
  events: LogEvent[]

  setCamera: (s: CameraState, error?: string | null) => void
  setModel: (s: ModelState, delegate?: Delegate | null) => void
  pushFrame: (f: FrameAnalysis) => void
  setSpoofModel: (s: ModelState) => void
  setAudio: (s: AudioState) => void
  patchProctor: (p: Partial<ProctorState>) => void
  pushProctorEvent: (e: ProctorEventEntry) => void
  resetProctor: () => void
  pushSpoof: (s: SpoofSample) => void
  toggleMesh: () => void
  patchRun: (p: Partial<RunState>) => void
  appendTrace: (steps: TraceStep[]) => void
  log: (level: LogLevel, source: LogEvent['source'], message: string) => void
  resetRun: () => void
}

export const initialRun: RunState = {
  phase: 'idle',
  mode: null,
  sessionId: null,
  sequence: [],
  index: 0,
  results: [],
  progress: 0,
  countdown: 0,
  pausedReason: null,
  decision: null,
  report: null,
  trace: [],
  agentSteps: 0,
}

const push = (arr: number[], v: number) => {
  const next = arr.length >= HISTORY ? arr.slice(1) : arr.slice()
  next.push(v)
  return next
}

export const useVerification = create<VerificationStore>((set) => ({
  sessionId: randomId('hg_'),
  startedAt: Date.now(),
  camera: 'idle',
  cameraError: null,
  model: 'idle',
  delegate: null,
  spoofModel: 'idle',
  spoofLatest: null,
  audio: 'idle',
  proctor: initialProctor,
  frame: null,
  history: { blink: [], yaw: [], pitch: [], smile: [], spoof: [] },
  showMesh: true,
  run: initialRun,
  events: [],

  setCamera: (camera, cameraError = null) => set({ camera, cameraError }),
  setModel: (model, delegate) => set((s) => ({ model, delegate: delegate ?? s.delegate })),
  pushFrame: (frame) =>
    set((s) => ({
      frame,
      history: {
        blink: push(s.history.blink, frame.eyes?.blinkScore ?? 0),
        yaw: push(s.history.yaw, frame.pose?.yaw ?? 0),
        pitch: push(s.history.pitch, frame.pose?.pitch ?? 0),
        smile: push(s.history.smile, frame.smile ?? 0),
        spoof: s.history.spoof,
      },
    })),
  setSpoofModel: (spoofModel) => set({ spoofModel }),
  setAudio: (audio) => set({ audio }),
  patchProctor: (p) => set((s) => ({ proctor: { ...s.proctor, ...p } })),
  pushProctorEvent: (e) => set((s) => ({ proctor: { ...s.proctor, events: [e, ...s.proctor.events].slice(0, 100) } })),
  resetProctor: () => set({ proctor: initialProctor }),
  pushSpoof: (sample) =>
    set((s) => ({ spoofLatest: sample, history: { ...s.history, spoof: push(s.history.spoof, sample.pReal) } })),
  toggleMesh: () => set((s) => ({ showMesh: !s.showMesh })),
  patchRun: (p) => set((s) => ({ run: { ...s.run, ...p } })),
  appendTrace: (steps) =>
    set((s) => {
      if (!steps.length) return s
      const step = s.run.agentSteps + 1
      const t = Date.now()
      const entries = steps.map((x) => ({ ...x, id: randomId('t'), step, t }))
      return { run: { ...s.run, agentSteps: step, trace: [...s.run.trace, ...entries].slice(-160) } }
    }),
  log: (level, source, message) =>
    set((s) => ({
      events: [{ id: randomId('e'), t: Date.now(), level, source, message }, ...s.events].slice(0, 80),
    })),
  resetRun: () => set({ run: initialRun }),
}))
