import type { ChallengeCategory, ChallengeResult, ChallengeSpec, ChallengeType, Decision, Directive, ServerVerdict, TraceStep } from '../challenges/challengeTypes'
import { request } from './api'

// ── Wire types (snake_case, as the FastAPI backend sends them) ──
interface ChallengeWire {
  id: string
  type: ChallengeType
  category: ChallengeCategory
  sequence_number: number
  timeout_ms: number
  params: { purpose?: ChallengeSpec['purpose']; guidance?: string; waypoints?: number[]; segment_ms?: number }
  nonce: string | null
  rationale: string
}

interface DecisionWire {
  status: Decision['status']
  risk_score: number
  satisfied: string[]
  missing: string[]
  rules: Decision['rules']
  explanation: string
  policy_version: string
}

interface AgentStepWire {
  action: 'challenge' | 'decision'
  challenge: ChallengeWire | null
  decision: DecisionWire | null
  trace: TraceStep[]
}

interface EvidenceAckWire {
  passed: boolean
  reason: string | null
  integrity_violation: boolean
  marginal: boolean
}

export type ClientEventType = 'face_lost' | 'face_reacquired' | 'multiple_faces' | 'challenge_paused' | 'challenge_resumed' | 'quality_warning'

const toSpec = (c: ChallengeWire): ChallengeSpec => ({
  id: c.id,
  type: c.type,
  category: c.category,
  timeoutMs: c.timeout_ms,
  nonce: c.nonce,
  rationale: c.rationale,
  purpose: c.params.purpose,
  guidance: c.params.guidance,
  params: c.params.waypoints ? { waypoints: c.params.waypoints, segmentMs: c.params.segment_ms ?? 1300 } : undefined,
})

export const toDecision = (d: DecisionWire): Decision => ({
  status: d.status,
  explanation: d.explanation,
  rules: d.rules,
  riskScore: d.risk_score,
  satisfied: d.satisfied,
  missing: d.missing,
  source: 'server',
  policyVersion: d.policy_version,
})

const toDirective = (s: AgentStepWire): Directive =>
  s.action === 'challenge' && s.challenge
    ? { kind: 'challenge', spec: toSpec(s.challenge), trace: s.trace }
    : { kind: 'decision', decision: toDecision(s.decision!), trace: s.trace }

/** Thin client for one verification session. Holds the session's bearer credential in memory only. */
export class SessionClient {
  readonly sessionId: string
  private readonly token: string

  private constructor(sessionId: string, token: string) {
    this.sessionId = sessionId
    this.token = token
  }

  static async create(): Promise<SessionClient> {
    const s = await request<{ session_id: string; session_token: string }>('/sessions', { method: 'POST', timeoutMs: 4000 })
    return new SessionClient(s.session_id, s.session_token)
  }

  private path(p: string) {
    return `/sessions/${this.sessionId}${p}`
  }

  async start(): Promise<Directive> {
    return toDirective(await request<AgentStepWire>(this.path('/start'), { method: 'POST', token: this.token }))
  }

  async next(): Promise<Directive> {
    return toDirective(await request<AgentStepWire>(this.path('/agent/next'), { method: 'POST', token: this.token }))
  }

  async complete(): Promise<Decision> {
    return toDecision(await request<DecisionWire>(this.path('/complete'), { method: 'POST', token: this.token }))
  }

  async submitEvidence(spec: ChallengeSpec, r: ChallengeResult): Promise<ServerVerdict> {
    const ack = await request<EvidenceAckWire>(this.path('/evidence'), {
      method: 'POST',
      token: this.token,
      body: {
        challenge_id: spec.id,
        challenge_nonce: spec.nonce,
        client_passed: r.passed,
        duration_ms: r.durationMs,
        quality_score: Math.max(0, Math.min(1, r.qualityScore)),
        evidence: r.evidence,
      },
    })
    return { passed: ack.passed, reason: ack.reason, integrityViolation: ack.integrity_violation, marginal: ack.marginal }
  }

  /** Fire-and-forget presence event; failures are ignored. */
  report(event_type: ClientEventType, metadata: Record<string, string | number | boolean> = {}) {
    request(this.path('/events'), { method: 'POST', token: this.token, body: { event_type, metadata } }).catch(() => {})
  }
}
