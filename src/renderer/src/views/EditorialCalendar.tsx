// Calendrier éditorial (B08) : vue mensuelle des brouillons, contenus programmés, publiés et événements.
import { useMemo, useState } from 'react'
import type { Content } from '@shared/model'
import { STATUS_LABELS, TYPE_LABELS, useApp } from '../state'

function dateOf(c: Content): string | undefined {
  if (c.type === 'event') return c.startAt
  return c.publishAt ?? c.remote?.publishedAt ?? (c.status === 'draft' ? c.updatedAt : undefined)
}

const DAYS = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.']

export function EditorialCalendar() {
  const { contents, go } = useApp()
  const [month, setMonth] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [showDrafts, setShowDrafts] = useState(true)

  const byDay = useMemo(() => {
    const map = new Map<string, Content[]>()
    for (const c of contents) {
      if (!showDrafts && c.status === 'draft') continue
      const d = dateOf(c)
      if (!d) continue
      const day = new Date(d)
      const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`
      map.set(key, [...(map.get(key) ?? []), c])
    }
    return map
  }, [contents, showDrafts])

  const first = new Date(month)
  const offset = (first.getDay() + 6) % 7
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells: (Date | null)[] = [...Array(offset).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))]
  while (cells.length % 7) cells.push(null)
  const today = new Date().toDateString()

  return (
    <section>
      <header className="page-head">
        <h1>Calendrier éditorial</h1>
        <div className="row">
          <label className="inline">
            <input type="checkbox" checked={showDrafts} onChange={(e) => setShowDrafts(e.target.checked)} /> Afficher les brouillons
          </label>
          <button onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Mois précédent">
            ‹
          </button>
          <strong className="month">{month.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</strong>
          <button onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Mois suivant">
            ›
          </button>
        </div>
      </header>
      <p className="muted">Vue interne à l’éditeur : elle n’est pas publiée. L’agenda public se compose des contenus de type Événement.</p>
      <div className="cal">
        {DAYS.map((d) => (
          <div key={d} className="cal-h">
            {d}
          </div>
        ))}
        {cells.map((d, i) => (
          <div key={i} className={`cal-cell ${d && d.toDateString() === today ? 'today' : ''} ${d ? '' : 'off'}`}>
            {d && <span className="cal-day">{d.getDate()}</span>}
            {d &&
              (byDay.get(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`) ?? []).map((c) => (
                <button key={c.id} className={`cal-item ${c.status} ${c.type}`} onClick={() => go({ name: 'edit', id: c.id })} title={`${TYPE_LABELS[c.type].one} · ${STATUS_LABELS[c.status]}`}>
                  {c.type === 'event' ? '◆ ' : ''}
                  {c.title || '(sans titre)'}
                </button>
              ))}
          </div>
        ))}
      </div>
      <p className="legend">
        <span className="cal-item draft">Brouillon</span> <span className="cal-item scheduled">Programmé</span> <span className="cal-item published">Publié</span> <span className="cal-item event">◆ Événement</span>
      </p>
    </section>
  )
}
