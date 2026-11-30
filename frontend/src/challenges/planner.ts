import { ApiError } from '../services/api'
import { SessionClient, type ClientEventType, type SessionReport } from '../services/sessionService'
import { CATEGORY_POOL, CHALLENGE_META, type ChallengeCategory, type ChallengeResult, type ChallengeSpec, type ChallengeType, type Decision, type DecisionRule, type Directive, type ServerVerdict } from './challengeTypes'
import { followDuration } from './challengeValidator'
import { pick, randomFloat, randomId } from './random'

/** Decides what happens next. The runner only executes what a planner returns. */
export interface Planner {
  readonly mode: 'server' | 'local'
  readonly sessionId: string
  begin(): Promise<Directive>
  submit(spec: ChallengeSpec, result: ChallengeResult): Promise<{ verdict?: ServerVerdict; directive: Directive }>
  report(event: ClientEventType, meta?: Record<string, string | number | boolean>): void
  /** Full server-side report; only available for server sessions. */
  fetchReport?(): Promise<SessionReport>
}

// ── Server: LangGraph agent + deterministic policy engine ───────────────
export class ServerPlanner implements Planner {
  readonly mode = 'server' as const
  readonly client: SessionClient

  private constructor(client: SessionClient) {
    this.client = client
  }

  static async connect(): Promise<ServerPlanner> {
    return new ServerPlanner(await SessionClient.create())
  }

  get sessionId() {
    return this.client.sessionId
  }

  begin() {
    return this.client.start()
  }

  async submit(spec: ChallengeSpec, result: ChallengeResult) {
    let verdict: ServerVerdict | undefined
    try {
      verdict = await this.client.submitEvidence(spec, result)
    } catch (err) {
      // HTTP rejections (expired, replay…) are recorded server-side; the agent will react on the next step.
      if (!(err instanceof ApiError)) throw err
    }
    return { verdict, directive: await this.client.next() }
  }

  report(event: ClientEventType, meta?: Record<string, string | number | boolean>) {
    this.client.report(event, meta)
  }

  fetchReport() {
    return this.client.fetchReport()
  }
}

// ── Local: offline fallback with the same shape of rules ────────────────
const REQUIRED: ChallengeCategory[] = ['head', 'eyes', 'tracking', 'voice']
const MAX_RETRIES = 2

export function makeSpec(type: ChallengeType, extra: Partial<ChallengeSpec> = {}): ChallengeSpec {
  const category = CHALLENGE_META[type].category
  if (type === 'follow_dot') {
    const s = randomFloat() < 0.5 ? -1 : 1
    const amp = () => 0.6 + 0.4 * randomFloat()
    const params = { waypoints: [0, s * amp(), -s * amp(), s * amp()], segmentMs: 1300 }
    return { id: randomId('c_'), type, category, params, timeoutMs: followDuration(params) + 1500, ...extra }
  }
  if (type === 'speak_digits') {
    const digits = Array.from({ length: 4 }, () => Math.floor(randomFloat() * 10)).join('')
    return { id: randomId('c_'), type, category, digits, timeoutMs: 10000, ...extra }
  }
  return { id: randomId('c_'), type, category, timeoutMs: 8000, ...extra }
}

const effectivePass = (r: ChallengeResult) => r.server?.passed ?? r.passed

export class LocalPlanner implements Planner {
  readonly mode = 'local' as const
  readonly sessionId = randomId('local_')
  private results: ChallengeResult[]
  private retries: number

  /** Can be seeded with results from a server session that lost connectivity. */
  constructor(seed: ChallengeResult[] = []) {
    this.results = [...seed]
    this.retries = Math.max(0, seed.length - new Set(seed.map((r) => r.category)).size)
  }

  async begin(): Promise<Directive> {
    return this.next()
  }

  async submit(_spec: ChallengeSpec, result: ChallengeResult) {
    this.results.push(result)
    return { directive: this.next() }
  }

  report() {}

  private next(): Directive {
    const satisfied = new Set(this.results.filter(effectivePass).map((r) => r.category))
    const attempted = new Set(this.results.map((r) => r.category))
    const missing = REQUIRED.filter((c) => !satisfied.has(c))
    const unattempted = missing.filter((c) => !attempted.has(c))

    if (unattempted.length) {
      const cat = pick(unattempted)
      const rationale = `No ${cat} evidence yet`
      return { kind: 'challenge', spec: makeSpec(pick(CATEGORY_POOL[cat]), { purpose: 'required', rationale }), trace: [{ node: 'local', message: `${rationale} — issuing ${cat} challenge` }] }
    }
    if (missing.length && this.retries < MAX_RETRIES) {
      const cat = missing[0]
      const last = this.results.filter((r) => r.category === cat).at(-1)!
      const pool = CATEGORY_POOL[cat].filter((t) => t !== last.type)
      this.retries++
      const rationale = `${CHALLENGE_META[last.type].title} failed — retry ${this.retries}/${MAX_RETRIES}`
      return { kind: 'challenge', spec: makeSpec(pick(pool.length ? pool : CATEGORY_POOL[cat]), { purpose: 'retry', rationale }), trace: [{ node: 'local', message: rationale }] }
    }
    return { kind: 'decision', decision: this.decide(missing), trace: [{ node: 'local', message: 'Local rules produced a provisional decision' }] }
  }

  private decide(missing: ChallengeCategory[]): Decision {
    const failed = this.results.filter((r) => !effectivePass(r))
    const meanQ = failed.reduce((s, r) => s + r.qualityScore, 0) / Math.max(1, failed.length)

    // Same aggregation as the server: frame-weighted mean P(real).
    const sums = this.results.reduce((a, r) => (r.spoof ? { f: a.f + r.spoof.frames, real: a.real + r.spoof.meanReal * r.spoof.frames, atk: a.atk + r.spoof.attackRatio * r.spoof.frames, min: Math.min(a.min, r.spoof.minReal) } : a), { f: 0, real: 0, atk: 0, min: 1 })
    const spoof = sums.f ? { frames: sums.f, attackScore: 1 - sums.real / sums.f, attackFrameRatio: sums.atk / sums.f, minReal: sums.min } : null

    let status: Decision['status'] = !missing.length ? 'PASS_CHECKS' : meanQ < 0.5 ? 'INCONCLUSIVE' : 'ESCALATE'
    // Advisory mode, matching the server policy: the model alone never escalates.
    let r3: DecisionRule
    if (!spoof || spoof.frames < 12) {
      r3 = { rule: 'R3', title: 'Anti-spoofing', outcome: 'warn', detail: `Only ${spoof?.frames ?? 0} frames analysed (advisory)` }
    } else if (spoof.attackScore >= 0.5) {
      r3 = { rule: 'R3', title: 'Anti-spoofing', outcome: 'fail', detail: `Possible attack: score ${spoof.attackScore.toFixed(2)} over ${spoof.frames} frames — human review advised (advisory)` }
      if (status === 'PASS_CHECKS') status = 'INCONCLUSIVE'
    } else {
      r3 = { rule: 'R3', title: 'Anti-spoofing', outcome: 'pass', detail: `Attack score ${spoof.attackScore.toFixed(2)} over ${spoof.frames} frames` }
    }
    const rules: DecisionRule[] = [
      { rule: 'R1', title: 'Input validity', outcome: 'skip', detail: 'Server unavailable — evidence integrity not verified' },
      missing.length
        ? { rule: 'R2', title: 'Mandatory challenges', outcome: 'fail', detail: `Unsatisfied: ${missing.join(', ')}` }
        : { rule: 'R2', title: 'Mandatory challenges', outcome: 'pass', detail: 'All required categories satisfied' },
      r3,
    ]
    return {
      status,
      rules,
      riskScore: null,
      satisfied: REQUIRED.filter((c) => !missing.includes(c)),
      missing,
      spoof,
      source: 'local',
      explanation: 'Offline provisional result from client-side rules. It has not been validated by the server and must not be relied on.',
    }
  }
}

/** Prefer the backend agent; fall back to local rules when it is unreachable. */
export async function connectPlanner(): Promise<{ planner: Planner; fallbackReason?: string }> {
  try {
    return { planner: await ServerPlanner.connect() }
  } catch (err) {
    return { planner: new LocalPlanner(), fallbackReason: (err as Error).message }
  }
}
