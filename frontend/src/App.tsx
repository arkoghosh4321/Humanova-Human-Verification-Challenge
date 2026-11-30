import { AnimatePresence, motion } from 'motion/react'
import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { Nav } from './components/Nav'
import { ease } from './components/ui'
import Home from './pages/Home'

// The console pulls in MediaPipe; keep it out of the landing-page bundle.
const Verification = lazy(() => import('./pages/Verification'))
const Report = lazy(() => import('./pages/Report'))
const MonitoringReport = lazy(() => import('./pages/MonitoringReport'))

function Page({ children }: { children: ReactNode }) {
  return (
    <motion.main
      initial={{ opacity: 0, filter: 'blur(6px)' }}
      animate={{ opacity: 1, filter: 'blur(0px)' }}
      exit={{ opacity: 0, filter: 'blur(6px)' }}
      transition={{ duration: 0.5, ease }}
    >
      {children}
    </motion.main>
  )
}

export default function App() {
  const location = useLocation()

  useEffect(() => {
    if (!location.hash) window.scrollTo({ top: 0 })
  }, [location.pathname, location.hash])

  return (
    <div className="grain min-h-screen">
      <div className="no-print"><Nav /></div>
      <AnimatePresence mode="wait">
        <Routes location={location} key={location.pathname}>
          <Route path="/" element={<Page><Home /></Page>} />
          <Route path="/verify" element={<Page><Suspense fallback={<div className="min-h-screen" />}><Verification /></Suspense></Page>} />
          <Route path="/report" element={<Page><Suspense fallback={<div className="min-h-screen" />}><Report /></Suspense></Page>} />
          <Route path="/report/monitoring" element={<Page><Suspense fallback={<div className="min-h-screen" />}><MonitoringReport /></Suspense></Page>} />
        </Routes>
      </AnimatePresence>
    </div>
  )
}
