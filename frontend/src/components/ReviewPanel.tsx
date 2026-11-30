import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { ApiError } from '../services/api'
import { submitReview, type ReviewInfo, type SessionReport } from '../services/sessionService'
import { useVerification } from '../store/verificationStore'
import { ease } from './ui'

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '')

const STATE: Record<ReviewInfo['status'], { label: string; c: string; icon: string }> = {
  not_required: { label: 'No human review required', c: 'text-ink-dim border-line-strong', icon: '—' },
  pending: { label: 'Awaiting human review', c: 'text-warn border-warn/50 bg-warn/5', icon: '!' },
  cleared: { label: 'Reviewed — cleared', c: 'text-pass border-pass/50 bg-pass/5', icon: '✓' },
  confirmed: { label: 'Reviewed — problem confirmed', c: 'text-fail border-fail/50 bg-fail/5', icon: '✕' },
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return 'Wrong reviewer key.'
    if (err.status === 503) return 'Reviewer access is not set up on the server (HG_REVIEWER_KEY).'
    if (err.status === 429) return 'Too many attempts — wait a minute.'
    return err.message
  }
  return (err as Error).message
}

/** Human review of a session — stored next to the system verdict, never replacing it. */
export function ReviewPanel({ report }: { report: SessionReport }) {
  const review = report.review
  const patchRun = useVerification((s) => s.patchRun)
  const [open, setOpen] = useState(false)
  const [key, setKey] = useState('')
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!review) return null

  const st = STATE[review.status]
  const decided = review.status === 'cleared' || review.status === 'confirmed'
  const showForm = open || review.status === 'pending'

  async function decide(decision: 'cleared' | 'confirmed') {
    setBusy(true)
    setError(null)
    try {
      const updated = await submitReview(report.sessionId, key, { decision, reviewer: name, note })
      patchRun({ report: { ...report, review: updated, retention: report.retention && { ...report.retention, held_for_review: false } } })
      setOpen(false)
      setKey('') // never keep the key around longer than needed
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className={`rounded-xl border p-5 ${st.c}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-7 place-items-center rounded-full border border-current font-mono text-[13px]">{st.icon}</span>
            <span className="text-[17px]">{st.label}</span>
          </div>
          {decided && <span className="font-mono text-[11px] text-ink-mute">{review.reviewed_by} · {fmt(review.reviewed_at)}</span>}
        </div>
        {review.reason && <p className="mt-2 text-[13.5px] text-ink-dim">Reason: {review.reason}</p>}
        {decided && review.note && <p className="mt-2 border-l-2 border-current/40 pl-3 text-[14px] text-ink-dim">“{review.note}”</p>}
        <p className="mt-3 font-mono text-[10.5px] text-ink-mute">
          The system’s own result above is kept unchanged; this records what a person concluded.
        </p>
      </div>

      {!showForm && (
        <button onClick={() => setOpen(true)} className="no-print font-mono text-[12px] text-ink-dim underline decoration-line-strong underline-offset-4 hover:text-ink">
          {decided ? 'Change the review' : 'Review this session anyway'}
        </button>
      )}

      <AnimatePresence>
        {showForm && (
          <motion.form
            initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.4, ease }}
            onSubmit={(e) => e.preventDefault()}
            className="no-print overflow-hidden rounded-xl border border-line-strong bg-panel"
          >
            <div className="grid gap-4 p-5 md:grid-cols-2">
              <label className="block">
                <span className="kicker">Reviewer key</span>
                <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-line-strong bg-field px-3 py-2 font-mono text-[13px] outline-none focus:border-ember" />
              </label>
              <label className="block">
                <span className="kicker">Your name</span>
                <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Prof. Sharma"
                  className="mt-1.5 w-full rounded-lg border border-line-strong bg-field px-3 py-2 text-[14px] outline-none placeholder:text-ink-mute focus:border-ember" />
              </label>
              <label className="block md:col-span-2">
                <span className="kicker">Note (what you checked and why)</span>
                <textarea value={note} maxLength={1000} rows={3} onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Second voice was a family member entering the room; the candidate stopped immediately."
                  className="mt-1.5 w-full resize-y rounded-lg border border-line-strong bg-field px-3 py-2 text-[14px] outline-none placeholder:text-ink-mute focus:border-ember" />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4">
              <button type="button" disabled={busy || !key || name.trim().length < 2} onClick={() => void decide('cleared')}
                className="rounded-full border border-pass/50 px-5 py-2 text-[13px] text-pass transition-colors hover:bg-pass/10 disabled:cursor-not-allowed disabled:opacity-40">
                ✓ Clear — no problem
              </button>
              <button type="button" disabled={busy || !key || name.trim().length < 2} onClick={() => void decide('confirmed')}
                className="rounded-full border border-fail/50 px-5 py-2 text-[13px] text-fail transition-colors hover:bg-fail/10 disabled:cursor-not-allowed disabled:opacity-40">
                ✕ Confirm problem
              </button>
              {open && review.status !== 'pending' && (
                <button type="button" onClick={() => setOpen(false)} className="font-mono text-[12px] text-ink-mute hover:text-ink">cancel</button>
              )}
              {busy && <span className="font-mono text-[12px] text-ink-mute">saving…</span>}
              {error && <span className="text-[13px] text-fail">{error}</span>}
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  )
}

/** One-line data-retention notice for report footers. */
export function RetentionNote({ report }: { report: SessionReport }) {
  const r = report.retention
  if (!r) return null
  if (!r.delete_after) return <span>This record is kept until deleted manually.</span>
  return (
    <span>
      This record is deleted automatically after {r.retention_days} days
      {r.held_for_review ? ' — but kept longer while a human review is pending.' : ` (on ${new Date(r.delete_after).toLocaleDateString([], { dateStyle: 'medium' })}).`}
    </span>
  )
}
