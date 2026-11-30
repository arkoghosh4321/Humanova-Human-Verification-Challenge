import { motion, useMotionValueEvent, useScroll } from 'motion/react'
import { useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { ease, Logo } from './ui'

export function Nav() {
  const { scrollY } = useScroll()
  const [scrolled, setScrolled] = useState(false)
  useMotionValueEvent(scrollY, 'change', (y) => setScrolled(y > 24))

  const link = ({ isActive }: { isActive: boolean }) =>
    `relative px-3 py-1.5 text-[13px] transition-colors ${isActive ? 'text-ink' : 'text-ink-dim hover:text-ink'}`

  return (
    <motion.header
      initial={{ y: -20, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.8, ease }}
      className={`fixed inset-x-0 top-0 z-50 transition-[background,border-color,backdrop-filter] duration-500 ${
        scrolled ? 'border-b border-line bg-field/75 backdrop-blur-xl' : 'border-b border-transparent'
      }`}
    >
      <nav className="mx-auto flex h-16 max-w-[1400px] items-center justify-between px-5 md:px-10">
        <Link to="/" aria-label="HumanGuard home">
          <Logo />
        </Link>
        <div className="hidden items-center gap-1 md:flex">
          <NavLink to="/" end className={link}>Overview</NavLink>
          <a href="/#capabilities" className="px-3 py-1.5 text-[13px] text-ink-dim transition-colors hover:text-ink">Capabilities</a>
          <a href="/#monitoring" className="px-3 py-1.5 text-[13px] text-ink-dim transition-colors hover:text-ink">Monitoring</a>
          <a href="/#limits" className="px-3 py-1.5 text-[13px] text-ink-dim transition-colors hover:text-ink">Limits</a>
          <NavLink to="/verify" className={link}>Console</NavLink>
          <NavLink to="/report" className={link}>Report</NavLink>
        </div>
        <Link
          to="/verify"
          className="group relative inline-flex items-center gap-2 overflow-hidden rounded-full border border-line-strong px-4 py-2 text-[13px] transition-colors hover:border-ember"
        >
          <span className="absolute inset-0 -translate-x-full bg-ember transition-transform duration-500 ease-[cubic-bezier(.22,1,.36,1)] group-hover:translate-x-0" />
          <span className="relative transition-colors group-hover:text-field">Start verification</span>
          <span className="relative transition-colors group-hover:text-field">→</span>
        </Link>
      </nav>
    </motion.header>
  )
}
