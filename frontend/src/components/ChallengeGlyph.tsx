import { motion } from 'motion/react'
import type { ChallengeType } from '../challenges/challengeTypes'

const loop = { duration: 2.4, repeat: Infinity, ease: 'easeInOut' as const }

/** Small looping diagrams that show what each challenge asks for. */
export function ChallengeGlyph({ type }: { type: ChallengeType | 'look_updown' | 'turn' }) {
  const stroke = 'var(--color-ink-dim)'
  return (
    <svg viewBox="0 0 80 80" className="size-full" aria-hidden>
      {type === 'blink_twice' && (
        <>
          <motion.ellipse cx="40" cy="40" rx="22" fill="none" stroke={stroke} strokeWidth="1.5"
            animate={{ ry: [11, 11, 1, 11, 1, 11, 11] }} transition={{ ...loop, times: [0, 0.3, 0.38, 0.46, 0.54, 0.62, 1] }} />
          <motion.circle cx="40" cy="40" r="5" fill="var(--color-ember)"
            animate={{ scaleY: [1, 1, 0, 1, 0, 1, 1] }} transition={{ ...loop, times: [0, 0.3, 0.38, 0.46, 0.54, 0.62, 1] }} />
        </>
      )}
      {(type === 'turn' || type === 'turn_left' || type === 'turn_right') && (
        <>
          <ellipse cx="40" cy="40" rx="18" ry="23" fill="none" stroke={stroke} strokeWidth="1.5" />
          <motion.g animate={{ x: [0, -9, 0, 9, 0] }} transition={{ ...loop, duration: 3.2 }}>
            <circle cx="33" cy="36" r="2" fill={stroke} />
            <circle cx="47" cy="36" r="2" fill={stroke} />
            <path d="M40 40 l-2 7 h4" fill="none" stroke="var(--color-ember)" strokeWidth="1.5" />
          </motion.g>
        </>
      )}
      {(type === 'look_updown' || type === 'look_up' || type === 'look_down') && (
        <>
          <ellipse cx="40" cy="40" rx="18" ry="23" fill="none" stroke={stroke} strokeWidth="1.5" />
          <motion.g animate={{ y: [0, -7, 0, 7, 0] }} transition={{ ...loop, duration: 3.2 }}>
            <circle cx="33" cy="37" r="2" fill={stroke} />
            <circle cx="47" cy="37" r="2" fill={stroke} />
            <path d="M40 41 l-2 6 h4" fill="none" stroke="var(--color-ember)" strokeWidth="1.5" />
          </motion.g>
        </>
      )}
      {type === 'smile' && (
        <>
          <ellipse cx="40" cy="40" rx="18" ry="23" fill="none" stroke={stroke} strokeWidth="1.5" />
          <circle cx="33" cy="35" r="2" fill={stroke} />
          <circle cx="47" cy="35" r="2" fill={stroke} />
          <motion.path fill="none" stroke="var(--color-ember)" strokeWidth="1.8" strokeLinecap="round"
            animate={{ d: ['M32 49 Q40 49 48 49', 'M31 47 Q40 56 49 47', 'M32 49 Q40 49 48 49'] }} transition={loop} />
        </>
      )}
      {type === 'speak_digits' && (
        <>
          <ellipse cx="34" cy="40" rx="16" ry="21" fill="none" stroke={stroke} strokeWidth="1.5" />
          <motion.ellipse cx="34" cy="49" rx="5" fill="none" stroke="var(--color-ember)" strokeWidth="1.6" animate={{ ry: [1, 4, 1.5, 3.5, 1] }} transition={{ ...loop, duration: 1.4 }} />
          {[0, 1, 2].map((i) => (
            <motion.path key={i} d={`M${56 + i * 6} ${34 - i * 3} q4 ${6 + i * 3} 0 ${12 + i * 6}`} fill="none" stroke={stroke} strokeWidth="1.3" strokeLinecap="round"
              animate={{ opacity: [0.15, 1, 0.15] }} transition={{ ...loop, duration: 1.4, delay: i * 0.15 }} />
          ))}
        </>
      )}
      {type === 'spoof_scan' && (
        <>
          <rect x="18" y="14" width="44" height="52" rx="6" fill="none" stroke={stroke} strokeWidth="1.5" strokeDasharray="4 3" />
          <ellipse cx="40" cy="40" rx="13" ry="17" fill="none" stroke={stroke} strokeWidth="1.2" />
          <motion.line x1="16" x2="64" stroke="var(--color-ember)" strokeWidth="1.8" animate={{ y1: [16, 64, 16], y2: [16, 64, 16] }} transition={{ ...loop, duration: 2.2 }} />
        </>
      )}
      {type === 'follow_dot' && (
        <>
          <line x1="10" y1="62" x2="70" y2="62" stroke="var(--color-line-strong)" strokeDasharray="2 3" />
          <motion.circle cy="62" r="4" fill="var(--color-ember)" animate={{ cx: [14, 66, 14] }} transition={{ ...loop, duration: 3 }} />
          <ellipse cx="40" cy="32" rx="16" ry="9" fill="none" stroke={stroke} strokeWidth="1.5" />
          <motion.circle cy="33" r="4" fill={stroke} animate={{ cx: [31, 49, 31] }} transition={{ ...loop, duration: 3, delay: 0.15 }} />
        </>
      )}
    </svg>
  )
}
