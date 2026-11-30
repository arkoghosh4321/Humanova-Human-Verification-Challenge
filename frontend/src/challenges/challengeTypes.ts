import type { SpoofSummary } from '../vision/spoofInference'

export type ChallengeType =
  | 'blink_twice'
  | 'turn_left'
  | 'turn_right'
  | 'look_up'
  | 'look_down'
  | 'smile'
  | 'follow_dot'
  | 'spoof_scan'
  | 'speak_digits'

export type ChallengeCategory = 'eyes' | 'head' | 'expression' | 'tracking' | 'analysis' | 'voice'

export interface FollowDotParams {
  /** Horizontal waypoints in screen space, −1 (left) … 1 (right). */
  waypoints: number[]
  segmentMs: number
}

export interface ChallengeSpec {
  id: string
  type: ChallengeType
  category: ChallengeCategory
  timeoutMs: number
  params?: FollowDotParams
  /** Duration of a still texture scan (spoof_scan only). */
  scanMs?: number
  /** Random digits to read aloud (speak_digits only). */
  digits?: string
  /** One-time value from the server; echoed back with the evidence. */
  nonce?: string | null
  purpose?: 'required' | 'retry' | 'confirmation' | 'analysis' | 'spot_check'
  /** Why the agent chose this challenge. */
  rationale?: string
  /** User-facing advice attached by the agent (e.g. after a low-quality failure). */
  guidance?: string
}

export interface TraceStep {
  node: string
  message: string
}

export interface DecisionRule {
  rule: string
  title: string
  outcome: 'pass' | 'warn' | 'fail' | 'skip'
  detail: string
}

export interface Decision {
  status: ProvisionalStatus
  explanation: string
  rules: DecisionRule[]
  /** Display-only, uncalibrated. */
  riskScore: number | null
  satisfied: string[]
  missing: string[]
  /** Session-level anti-spoof aggregate (server) — null when none was collected. */
  spoof: { frames: number; attackScore: number; attackFrameRatio: number; minReal: number } | null
  /** 'server' = deterministic policy engine; 'local' = offline fallback rules. */
  source: 'server' | 'local'
  policyVersion?: string
  /** Who wrote `explanation`: an LLM (status still set by the policy engine) or the deterministic template. */
  explanationSource?: 'llm' | 'template'
  explanationModel?: string | null
  explanationTemplate?: string | null
}

export interface ServerVerdict {
  passed: boolean
  reason: string | null
  integrityViolation: boolean
  marginal: boolean
  spoofAccepted: boolean
  spoofNote: string | null
}

export type Directive =
  | { kind: 'challenge'; spec: ChallengeSpec; trace: TraceStep[] }
  | { kind: 'decision'; decision: Decision; trace: TraceStep[] }

export interface ChallengeResult {
  id: string
  type: ChallengeType
  category: ChallengeCategory
  passed: boolean
  durationMs: number
  /** Mean frame-quality score while the challenge was active (0–1). */
  qualityScore: number
  failureReason?: string
  evidence: Record<string, number>
  /** The server's re-validation — authoritative over `passed` when present. */
  server?: ServerVerdict
  /** Anti-spoof inference over the frames sampled while this challenge was active. */
  spoof?: SpoofSummary
}

/** Mirrors the decision statuses defined for the Risk & Decision Engine (M5). */
export type ProvisionalStatus = 'PASS_CHECKS' | 'RETRY' | 'INCONCLUSIVE' | 'ESCALATE'

export const CHALLENGE_META: Record<ChallengeType, { title: string; instruction: string; category: ChallengeCategory; strength: 'low' | 'medium' }> = {
  blink_twice: { title: 'Blink twice', instruction: 'Blink twice, naturally', category: 'eyes', strength: 'low' },
  turn_left: { title: 'Turn left', instruction: 'Slowly turn your head to your left', category: 'head', strength: 'medium' },
  turn_right: { title: 'Turn right', instruction: 'Slowly turn your head to your right', category: 'head', strength: 'medium' },
  look_up: { title: 'Look up', instruction: 'Tilt your head upward', category: 'head', strength: 'medium' },
  look_down: { title: 'Look down', instruction: 'Tilt your head downward', category: 'head', strength: 'medium' },
  smile: { title: 'Smile', instruction: 'Give a clear smile', category: 'expression', strength: 'low' },
  follow_dot: { title: 'Follow target', instruction: 'Follow the moving target with your eyes or head', category: 'tracking', strength: 'medium' },
  spoof_scan: { title: 'Texture scan', instruction: 'Hold still and look straight at the camera', category: 'analysis', strength: 'medium' },
  speak_digits: { title: 'Speak digits', instruction: 'Read these numbers aloud', category: 'voice', strength: 'medium' },
}

export const CATEGORY_POOL: Record<ChallengeCategory, ChallengeType[]> = {
  eyes: ['blink_twice'],
  head: ['turn_left', 'turn_right', 'look_up', 'look_down'],
  expression: ['smile'],
  tracking: ['follow_dot'],
  analysis: ['spoof_scan'],
  voice: ['speak_digits'],
}
