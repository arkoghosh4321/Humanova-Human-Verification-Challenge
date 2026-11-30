import { useEffect, useRef } from 'react'

const POINTS = 900

/**
 * Generative head-shaped point cloud with a travelling scan band.
 * Pure canvas — no images — and it sleeps when off-screen.
 */
export function PresenceOrb({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

    // Fibonacci sphere, squashed into a head-like ellipsoid.
    const golden = Math.PI * (3 - Math.sqrt(5))
    const pts = Array.from({ length: POINTS }, (_, i) => {
      const y = 1 - (i / (POINTS - 1)) * 2
      const r = Math.sqrt(1 - y * y)
      const th = golden * i
      const jaw = y < -0.2 ? 1 - (-0.2 - y) * 0.35 : 1
      return { x: Math.cos(th) * r * 0.82 * jaw, y: y * 1.08, z: Math.sin(th) * r * 0.9 * jaw }
    })

    let w = 0, h = 0, dpr = 1
    const resize = () => {
      dpr = Math.min(2, devicePixelRatio || 1)
      const rect = canvas.getBoundingClientRect()
      w = rect.width
      h = rect.height
      canvas.width = w * dpr
      canvas.height = h * dpr
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    let pointerX = 0, pointerY = 0, tiltX = 0, tiltY = 0
    const onMove = (e: PointerEvent) => {
      pointerX = (e.clientX / innerWidth - 0.5) * 2
      pointerY = (e.clientY / innerHeight - 0.5) * 2
    }
    addEventListener('pointermove', onMove)

    let visible = true
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting))
    io.observe(canvas)

    let raf = 0
    const start = performance.now()
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      if (!visible) return
      const t = reduced ? 0 : (now - start) / 1000
      tiltX += (pointerY * 0.25 - tiltX) * 0.05
      tiltY += (pointerX * 0.5 - tiltY) * 0.05

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const R = Math.min(w, h) * 0.36
      const cx = w / 2, cy = h / 2
      const ay = t * 0.35 + tiltY
      const ax = -0.12 + tiltX
      const cyA = Math.cos(ay), syA = Math.sin(ay), cxA = Math.cos(ax), sxA = Math.sin(ax)
      const band = Math.sin(t * 0.9) * 1.05 // scan band height, −1…1

      for (const p of pts) {
        const x1 = p.x * cyA - p.z * syA
        const z1 = p.x * syA + p.z * cyA
        const y2 = p.y * cxA - z1 * sxA
        const z2 = p.y * sxA + z1 * cxA
        const persp = 2.6 / (2.6 + z2)
        const sx = cx + x1 * R * persp
        const sy = cy + y2 * R * persp
        const depth = (1 - z2) / 2 // 0 back … 1 front
        const inBand = Math.abs(p.y - band) < 0.045
        const size = (inBand ? 1.9 : 1.1) * persp
        ctx.fillStyle = inBand ? `rgba(255,106,43,${0.35 + depth * 0.65})` : `rgba(236,233,226,${0.06 + depth * 0.5})`
        ctx.fillRect(sx - size / 2, sy - size / 2, size, size)
      }
    }
    raf = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      removeEventListener('pointermove', onMove)
    }
  }, [])

  return (
    <div className={`relative aspect-square ${className}`}>
      {/* instrument rings */}
      <svg viewBox="0 0 400 400" className="absolute inset-0 size-full" aria-hidden>
        <circle cx="200" cy="200" r="196" fill="none" stroke="var(--color-line-strong)" />
        <g className="origin-center animate-[spin_60s_linear_infinite]">
          {Array.from({ length: 120 }, (_, i) => {
            const a = (i / 120) * Math.PI * 2
            const long = i % 10 === 0
            const r1 = 186, r2 = long ? 172 : 180
            return (
              <line key={i} x1={200 + Math.cos(a) * r1} y1={200 + Math.sin(a) * r1} x2={200 + Math.cos(a) * r2} y2={200 + Math.sin(a) * r2}
                stroke={long ? 'var(--color-ink-dim)' : 'var(--color-line-strong)'} strokeWidth={long ? 1.2 : 1} />
            )
          })}
        </g>
        <g className="origin-center animate-[spin_18s_linear_infinite_reverse]">
          <circle cx="200" cy="200" r="160" fill="none" stroke="var(--color-ember)" strokeOpacity=".7" strokeWidth="1.2" strokeDasharray="60 440 20 480" />
        </g>
        <circle cx="200" cy="200" r="150" fill="none" stroke="var(--color-line)" strokeDasharray="2 6" />
      </svg>
      <canvas ref={ref} className="absolute inset-[6%] size-[88%]" />
    </div>
  )
}
