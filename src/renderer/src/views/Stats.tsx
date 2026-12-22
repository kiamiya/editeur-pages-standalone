// Statistiques du site, lues dans Google Analytics (branchement dans « Outils connectés »).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ANALYTICS_PERIODS, channelLabel, contentsByPath, deviceLabel, evolution, type AnalyticsPeriod, type AnalyticsReport } from '@shared/analytics'
import { api, errorText, TYPE_LABELS, useApp } from '../state'
import { LineChart, day, nb } from '../components/LineChart'

const FIRST_PAGES = 15
const duration = (s: number) => (s >= 60 ? `${Math.floor(Math.round(s) / 60)} min ${String(Math.round(s) % 60).padStart(2, '0')} s` : `${Math.round(s)} s`)

export function Stats() {
  const { config, contents, go } = useApp()
  const connected = !!config.analytics?.propertyId
  const [days, setDays] = useState<AnalyticsPeriod>(28)
  const [report, setReport] = useState<AnalyticsReport | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(connected)
  const [measure, setMeasure] = useState<'views' | 'users'>('views')
  const [all, setAll] = useState(false)
  const request = useRef(0)

  const load = useCallback(async () => {
    const n = ++request.current
    setLoading(true)
    const r = await api.analytics.report(days).catch((e) => ({ ok: false as const, message: errorText(e) }))
    // Une réponse lente pour une période quittée entre-temps ne doit pas remplacer la bonne.
    if (n !== request.current) return
    setLoading(false)
    setError(r.ok ? '' : r.message)
    setReport(r.ok ? r.report : null)
  }, [days])
  useEffect(() => {
    if (connected) void load()
    return () => void request.current++
  }, [connected, load])

  const find = useMemo(() => contentsByPath(contents), [contents])

  if (!connected)
    return (
      <section>
        <header className="page-head">
          <h1>Statistiques</h1>
        </header>
        <div className="panel">
          <p>Branchez Google Analytics pour voir ici la fréquentation du site : visiteurs, pages les plus vues, provenance.</p>
          <button className="primary" onClick={() => go({ name: 'tools' })}>
            Ouvrir « Outils connectés »
          </button>
        </div>
      </section>
    )

  const unit = measure === 'views' ? 'pages vues' : 'visiteurs'
  const pages = report ? (all ? report.pages : report.pages.slice(0, FIRST_PAGES)) : []
  return (
    <section>
      <header className="page-head">
        <h1>Statistiques</h1>
        <button className="link" onClick={() => api.openExternal('https://analytics.google.com/')}>
          Ouvrir Google Analytics
        </button>
      </header>
      <div className="filters" style={{ alignItems: 'center' }}>
        <div className="seg" role="group" aria-label="Période">
          {ANALYTICS_PERIODS.map((d) => (
            <button key={d} className={d === days ? 'on' : ''} aria-pressed={d === days} onClick={() => setDays(d)}>
              {d} jours
            </button>
          ))}
        </div>
        <button disabled={loading} onClick={load}>
          {loading ? 'Chargement…' : 'Actualiser'}
        </button>
        {report && (
          <span className="muted small">
            Du {day(report.from)} au {day(report.to, { day: 'numeric', month: 'long', year: 'numeric' })}, comparé aux {report.days} jours précédents
          </span>
        )}
      </div>

      {error && (
        <div className="panel">
          <p className="error">{error}</p>
          <button onClick={() => go({ name: 'tools' })}>Vérifier le branchement</button>
        </div>
      )}
      {!report && loading && <p className="empty">Lecture des statistiques…</p>}

      {report && (
        <div style={{ opacity: loading ? 0.5 : 1 }} aria-busy={loading}>
          <div className="stat-grid">
            <Tile label="Visiteurs" value={nb(report.totals.users)} change={evolution(report.totals.users, report.previous.users)} />
            <Tile label="Visites" value={nb(report.totals.sessions)} change={evolution(report.totals.sessions, report.previous.sessions)} />
            <Tile label="Pages vues" value={nb(report.totals.views)} change={evolution(report.totals.views, report.previous.views)} />
            <Tile label="Durée moyenne d’une visite" value={duration(report.totals.avgDuration)} change={evolution(report.totals.avgDuration, report.previous.avgDuration)} />
          </div>

          {report.totals.sessions === 0 && report.totals.views === 0 && (
            <p className="warn">Aucune visite mesurée sur cette période. Si le site est en ligne, vérifiez que la balise Google Analytics y est installée.</p>
          )}

          <div className="panel">
            <div className="row between">
              <h2>{measure === 'views' ? 'Pages vues' : 'Visiteurs'} par jour</h2>
              <div className="seg" role="group" aria-label="Mesure affichée">
                <button className={measure === 'views' ? 'on' : ''} aria-pressed={measure === 'views'} onClick={() => setMeasure('views')}>
                  Pages vues
                </button>
                <button className={measure === 'users' ? 'on' : ''} aria-pressed={measure === 'users'} onClick={() => setMeasure('users')}>
                  Visiteurs
                </button>
              </div>
            </div>
            <LineChart points={report.daily.map((d) => ({ date: d.date, value: d[measure] }))} unit={unit} />
            <details>
              <summary>Voir le tableau</summary>
              <table className="table">
                <thead>
                  <tr>
                    <th>Jour</th>
                    <th className="num">Pages vues</th>
                    <th className="num">Visiteurs</th>
                  </tr>
                </thead>
                <tbody>
                  {[...report.daily].reverse().map((d) => (
                    <tr key={d.date}>
                      <td>{day(d.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</td>
                      <td className="num">{nb(d.views)}</td>
                      <td className="num">{nb(d.users)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>

          <div className="panel">
            <h2>Pages les plus vues</h2>
            {pages.length === 0 ? (
              <p className="muted">Aucune page vue sur cette période.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Page</th>
                    <th className="num">Pages vues</th>
                    <th className="num">Visiteurs</th>
                  </tr>
                </thead>
                <tbody>
                  {pages.map((p) => {
                    const c = find(p.path)
                    return (
                      <tr key={p.path}>
                        <td className="stat-path">
                          {c && (
                            <div>
                              <button className="link" onClick={() => go({ name: 'edit', id: c.id })}>
                                {c.title || 'Sans titre'}
                              </button>
                              <span className="tag">{TYPE_LABELS[c.type].one}</span>
                            </div>
                          )}
                          <span className={c ? 'muted small' : ''}>{p.path}</span>
                        </td>
                        <td className="num">{nb(p.views)}</td>
                        <td className="num">{nb(p.users)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {report.pages.length > FIRST_PAGES && (
              <p>
                <button className="link" onClick={() => setAll(!all)}>
                  {all ? 'Réduire la liste' : `Voir les ${report.pages.length} premières pages`}
                </button>
              </p>
            )}
            <p className="muted small">Les contenus publiés depuis l’éditeur portent leur titre : cliquez pour les ouvrir.</p>
          </div>

          <div className="two-cols">
            <Shares title="Provenance des visites" rows={report.channels.map((r) => ({ label: channelLabel(r.name), value: r.sessions }))} />
            <Shares title="Appareils" rows={report.devices.map((r) => ({ label: deviceLabel(r.name), value: r.sessions }))} />
          </div>
          {report.thresholded && <p className="muted small">Google masque une partie des petits volumes pour protéger l’anonymat des visiteurs : certains chiffres peuvent être incomplets.</p>}
        </div>
      )}
    </section>
  )
}

function Tile({ label, value, change }: { label: string; value: string; change: number | null }) {
  return (
    <div className="panel stat-tile">
      <div className="muted">{label}</div>
      <div className="stat-value">{value}</div>
      <div className={`small ${!change ? 'muted' : change > 0 ? 'up' : 'down'}`}>
        {change === null ? 'Pas de comparaison' : change === 0 ? 'Stable' : `${change > 0 ? '▲ +' : '▼ −'}${nb(Math.abs(change))} %`}
      </div>
    </div>
  )
}

function Shares({ title, rows }: { title: string; rows: { label: string; value: number }[] }) {
  const total = rows.reduce((s, r) => s + r.value, 0)
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <div className="panel" style={{ marginTop: 0 }}>
      <h2>{title}</h2>
      {rows.length === 0 && <p className="muted">Aucune visite sur cette période.</p>}
      <ul className="bars">
        {rows.map((r) => (
          <li key={r.label}>
            <div className="row between">
              <span>{r.label}</span>
              <span>
                <strong>{nb(r.value)}</strong> <span className="muted small">{total ? Math.round((r.value / total) * 100) : 0} %</span>
              </span>
            </div>
            <div className="bar" style={{ width: `${(r.value / max) * 100}%` }} />
          </li>
        ))}
      </ul>
    </div>
  )
}
