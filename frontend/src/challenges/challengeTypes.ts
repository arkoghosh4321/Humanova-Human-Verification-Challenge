export type ChallengeType =
  | 'blink_twice'
  | 'turn_left'
  | 'turn_right'
  | 'look_up'
  | 'look_down'
  | 'smile'
  | 'follow_dot'

export type ChallengeCategory = 'eyes' | 'head' | 'expression' | 'tracking'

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
}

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
}

export const CATEGORY_POOL: Record<ChallengeCategory, ChallengeType[]> = {
  eyes: ['blink_twice'],
  head: ['turn_left', 'turn_right', 'look_up', 'look_down'],
  expression: ['smile'],
  tracking: ['follow_dot'],
}
