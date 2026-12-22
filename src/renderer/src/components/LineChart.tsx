// Courbe journalière d'une seule mesure (statistiques) : repère vertical et valeur au survol ou aux flèches du clavier.
import { useEffect, useRef, useState } from 'react'

export interface Point {
  /** AAAA-MM-JJ */
  date: string
  value: number
}

const H = 240
const M = { top: 16, right: 32, bottom: 28, left: 56 }

export const nb = (n: number) => n.toLocaleString('fr-FR')
/** Jour civil, sans décalage de fuseau. */
export const day = (iso: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-FR', { ...opts, timeZone: 'UTC' })

/** Graduations entières et rondes, de 0 à au moins `max`. */
function ticks(max: number): number[] {
  const raw = Math.max(max, 1) / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(1, [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw)!)
  return Array.from({ length: Math.ceil(Math.max(max, 1) / step) + 1 }, (_, i) => i * step)
}

export function LineChart({ points, unit }: { points: Point[]; unit: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(800)
  const [at, setAt] = useState<number | null>(null)
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])

  const ys = ticks(Math.max(...points.map((p) => p.value)))
  const top = ys[ys.length - 1]
  const last = points.length - 1
  const x = (i: number) => M.left + (i / Math.max(last, 1)) * (w - M.left - M.right)
  const y = (v: number) => H - M.bottom - (v / top) * (H - M.top - M.bottom)
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join('')
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor((w - M.left) / 90))))
  const active = at === null ? null : Math.min(at, last)

  return (
    <div
      ref={box}
      className="chart"
      tabIndex={0}
      role="group"
      aria-label={`Courbe : ${unit} par jour, du ${day(points[0].date)} au ${day(points[last].date)}. Flèches gauche et droite pour lire chaque jour ; le tableau suit.`}
      onPointerMove={(e) => {
        const px = e.clientX - box.current!.getBoundingClientRect().left
        setAt(Math.max(0, Math.min(last, Math.round(((px - M.left) / (w - M.left - M.right)) * last))))
      }}
      onPointerLeave={() => setAt(null)}
      onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
        if (!d) return
        e.preventDefault()
        setAt((a) => Math.max(0, Math.min(last, (a ?? (d > 0 ? -1 : last + 1)) + d)))
      }}
    >
      <svg width={w} height={H} aria-hidden="true">
        {ys.map((v) => (
          <g key={v}>
            <line className="grid" x1={M.left} x2={w - M.right} y1={y(v)} y2={y(v)} />
            <text x={M.left - 8} y={y(v) + 4} textAnchor="end">
              {nb(v)}
            </text>
          </g>
        ))}
        {points.map((p, i) => i % every === 0 && (
          <text key={p.date} x={x(i)} y={H - 8} textAnchor="middle">
            {day(p.date)}
          </text>
        ))}
        <path className="area" d={`${line}L${x(last)},${y(0)}L${x(0)},${y(0)}Z`} />
        <path className="line" d={line} />
        {active !== null && (
          <>
            <line className="cross" x1={x(active)} x2={x(active)} y1={M.top} y2={H - M.bottom} />
            <circle cx={x(active)} cy={y(points[active].value)} r={5} />
          </>
        )}
      </svg>
      {active !== null && (
        <div className="chart-tip" role="status" style={x(active) > w / 2 ? { right: w - x(active) + 10 } : { left: x(active) + 10 }}>
          <strong>{nb(points[active].value)}</strong> {unit}
          <div className="muted small">{day(points[active].date, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        </div>
      )}
    </div>
  )
}
