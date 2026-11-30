import type { ChallengeCategory, ChallengeResult, ChallengeSpec, ChallengeType, Decision, Directive, ServerVerdict, TraceStep } from '../challenges/challengeTypes'
import { request } from './api'

// ── Wire types (snake_case, as the FastAPI backend sends them) ──
export interface ChallengeWire {
  id: string
  type: ChallengeType
  category: ChallengeCategory
  sequence_number: number
  timeout_ms: number
  params: { purpose?: ChallengeSpec['purpose']; guidance?: string; waypoints?: number[]; segment_ms?: number; duration_ms?: number; digits?: string }
  nonce: string | null
  rationale: string
}

interface DecisionWire {
  status: Decision['status']
  risk_score: number
  satisfied: string[]
  missing: string[]
  spoof: { frames: number; attack_score: number; attack_frame_ratio: number; min_real: number } | null
  rules: Decision['rules']
  explanation: string
  explanation_source?: 'llm' | 'template'
  explanation_model?: string | null
  explanation_template?: string | null
  policy_version: string
  decided_at: string
}

interface ReportWire {
  session_id: string
  session_status: string
  created_at: string
  completed_at: string | null
  decision: DecisionWire | null
  challenges: {
    sequence_number: number
    type: ChallengeType
    category: ChallengeCategory
    purpose: string
    rationale: string
    status: string
    passed: boolean | null
    duration_ms: number | null
    quality_score: number | null
    failure_reason: string | null
    evidence: Record<string, number> | null
    spoof: { frames: number; mean_real: number; min_real: number; attack_ratio: number } | null
  }[]
  event_counts: Record<string, number>
  monitoring: MonitoringSummary | null
  review: ReviewInfo | null
  retention: RetentionInfo | null
}

export interface ReviewInfo {
  status: 'not_required' | 'pending' | 'cleared' | 'confirmed'
  reason: string | null
  reviewed_by: string | null
  reviewed_at: string | null
  note: string | null
}

export interface RetentionInfo {
  retention_days: number
  delete_after: string | null
  held_for_review: boolean
}

/**
 * Record a human review. Uses the reviewer key (entered by the examiner), never the
 * candidate's session key — the server rejects session keys on this endpoint.
 */
export function submitReview(sessionId: string, reviewerKey: string, body: { decision: 'cleared' | 'confirmed'; reviewer: string; note: string }): Promise<ReviewInfo> {
  return request<ReviewInfo>(`/review/sessions/${sessionId}`, { method: 'POST', headers: { 'X-Reviewer-Key': reviewerKey }, body })
}

export interface SessionReport {
  sessionId: string
  sessionStatus: string
  createdAt: string
  completedAt: string | null
  decidedAt: string | null
  decision: Decision | null
  challenges: ReportWire['challenges']
  eventCounts: Record<string, number>
  monitoring: MonitoringSummary | null
  review: ReviewInfo | null
  retention: RetentionInfo | null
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
  spoof_accepted: boolean
  spoof_note: string | null
}

export type ProctorEventType =
  | 'gaze_away'
  | 'look_away'
  | 'background_noise'
  | 'no_face'
  | 'frequent_head_movement'
  | 'frequent_eye_movement'
  | 'multiple_faces'
  | 'foreign_speech'
  | 'spoof_suspected'

/** Every monitoring event, including live-check outcomes that only the server records. */
export type MonitoringEventType = ProctorEventType | 'spot_check_passed' | 'spot_check_failed'

export type ProctorStatus = 'CLEAN' | 'WARNED' | 'FLAGGED'

/** Server's view of monitoring — authoritative for points, status and flagging. */
export interface MonitorStatus {
  state: 'active' | 'ended'
  status: ProctorStatus
  points: number
  flag_points: number
  counts: Record<string, number>
  action: 'none' | 'warn' | 'flag' | 'ok'
  severity: 'minor' | 'major' | null
  message: string | null
  started_at: string
  ended_at: string | null
  expires_at: string
  /** Surprise live check the candidate must complete now (after a suspected photo/screen). */
  spot_check?: ChallengeWire | null
}

export interface MonitoringSummary {
  state: 'active' | 'ended'
  status: ProctorStatus
  points: number
  flag_points: number
  counts: Record<string, number>
  started_at: string
  ended_at: string | null
  flagged_at: string | null
  duration_s: number
  events: MonitoringEvent[]
  explanation: string
  rules: Record<string, { points: number; severity: 'minor' | 'major' }>
}

export interface MonitoringEvent {
  type: MonitoringEventType
  at_ms: number
  duration_ms: number
  detail: string
  points: number
  severity: 'minor' | 'major'
  cumulative_points: number
  recorded_at: string
}

export type ClientEventType = 'face_lost' | 'face_reacquired' | 'multiple_faces' | 'challenge_paused' | 'challenge_resumed' | 'quality_warning'

export const toSpec = (c: ChallengeWire): ChallengeSpec => ({
  id: c.id,
  type: c.type,
  category: c.category,
  timeoutMs: c.timeout_ms,
  nonce: c.nonce,
  rationale: c.rationale,
  purpose: c.params.purpose,
  guidance: c.params.guidance,
  params: c.params.waypoints ? { waypoints: c.params.waypoints, segmentMs: c.params.segment_ms ?? 1300 } : undefined,
  scanMs: c.params.duration_ms,
  digits: c.params.digits,
})

export const toDecision = (d: DecisionWire): Decision => ({
  status: d.status,
  explanation: d.explanation,
  rules: d.rules,
  riskScore: d.risk_score,
  satisfied: d.satisfied,
  missing: d.missing,
  spoof: d.spoof && { frames: d.spoof.frames, attackScore: d.spoof.attack_score, attackFrameRatio: d.spoof.attack_frame_ratio, minReal: d.spoof.min_real },
  source: 'server',
  policyVersion: d.policy_version,
  explanationSource: d.explanation_source ?? 'template',
  explanationModel: d.explanation_model ?? null,
  explanationTemplate: d.explanation_template ?? null,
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
        spoof: r.spoof && {
          model: r.spoof.model,
          frames: r.spoof.frames,
          mean_real: r.spoof.meanReal,
          min_real: r.spoof.minReal,
          attack_ratio: r.spoof.attackRatio,
          median_logit_diff: Math.max(-50, Math.min(50, r.spoof.medianLogitDiff)),
        },
      },
    })
    return {
      passed: ack.passed,
      reason: ack.reason,
      integrityViolation: ack.integrity_violation,
      marginal: ack.marginal,
      spoofAccepted: ack.spoof_accepted,
      spoofNote: ack.spoof_note,
    }
  }

  // ── Continuous monitoring ────────────────────────────────
  monitorStart(): Promise<MonitorStatus> {
    return request<MonitorStatus>(this.path('/monitor/start'), { method: 'POST', token: this.token })
  }

  monitorEvent(e: { type: ProctorEventType; at_ms: number; duration_ms: number; detail: string }): Promise<MonitorStatus> {
    return request<MonitorStatus>(this.path('/monitor/events'), { method: 'POST', token: this.token, body: e })
  }

  /** Answer to a live check; the server re-validates the numbers and decides pass/fail. */
  monitorSpotCheck(spec: ChallengeSpec, r: ChallengeResult): Promise<MonitorStatus> {
    return request<MonitorStatus>(this.path('/monitor/spot-check'), {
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
  }

  monitorEnd(): Promise<MonitorStatus> {
    return request<MonitorStatus>(this.path('/monitor/end'), { method: 'POST', token: this.token })
  }

  async fetchReport(): Promise<SessionReport> {
    const r = await request<ReportWire>(this.path('/result'), { token: this.token })
    return {
      sessionId: r.session_id,
      sessionStatus: r.session_status,
      createdAt: r.created_at,
      completedAt: r.completed_at,
      decidedAt: r.decision?.decided_at ?? null,
      decision: r.decision && toDecision(r.decision),
      challenges: r.challenges,
      eventCounts: r.event_counts,
      monitoring: r.monitoring,
      review: r.review,
      retention: r.retention,
    }
  }

  /** Fire-and-forget presence event; failures are ignored. */
  report(event_type: ClientEventType, metadata: Record<string, string | number | boolean> = {}) {
    request(this.path('/events'), { method: 'POST', token: this.token, body: { event_type, metadata } }).catch(() => {})
  }
}
