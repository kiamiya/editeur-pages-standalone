// Reprise du site existant : analyse des pages après autorisation de l'utilisateur.
import { useState } from 'react'
import type { ImportReportDto } from '@shared/api'
import { api, useApp } from '../state'

export function SiteImport() {
  const { reload, toast, go } = useApp()
  const [site, setSite] = useState('')
  const [urls, setUrls] = useState('')
  const [type, setType] = useState<'article' | 'page'>('article')
  const [selector, setSelector] = useState('')
  const [busy, setBusy] = useState('')
  const [report, setReport] = useState<ImportReportDto | null>(null)

  const discover = async () => {
    setBusy('discover')
    try {
      const r = await api.importer.discover(site)
      if (!r.ok || r.message) toast(r.message ?? 'Échec', r.ok ? 'info' : 'error')
      if (r.urls.length) setUrls(r.urls.join('\n'))
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy('')
    }
  }

  const run = async () => {
    const list = urls.split(/\s+/).map((u) => u.trim()).filter((u) => /^https?:\/\//.test(u))
    if (!list.length) return toast('Aucune adresse valide.', 'error')
    setBusy('run')
    const off = api.on('progress', (m) => setBusy(m))
    try {
      const r = await api.importer.run({ urls: list, type, selector: selector || undefined })
      if (!r.ok) toast(r.message ?? 'Échec', 'error')
      if (r.report) setReport(r.report)
      await reload()
    } finally {
      off()
      setBusy('')
    }
  }

  return (
    <section>
      <header className="page-head">
        <h1>Reprise du site existant</h1>
      </header>
      <p className="muted">
        L’éditeur récupère les pages et les images de l’ancien site et les convertit en contenus modifiables, enregistrés en brouillon. Avant toute analyse, il vous demande l’autorisation pour le site concerné. Il respecte robots.txt et limite le rythme à une page par seconde.
        Si l’ancien site est un WordPress, préférez « Contenus du site » dans la liste des actualités : la récupération par l’API est sans perte.
      </p>
      <div className="panel fields">
        <label>
          Adresse du site
          <div className="row">
            <input className="grow" value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://www.ancien-site.fr" />
            <button onClick={discover} disabled={!/^https?:\/\//.test(site) || !!busy}>
              {busy === 'discover' ? 'Analyse du plan du site…' : 'Lister les pages (sitemap.xml)'}
            </button>
          </div>
        </label>
        <label>
          Adresses à importer (une par ligne) — vous pouvez coller le listing d’URL du fichier Excel
          <textarea rows={10} value={urls} onChange={(e) => setUrls(e.target.value)} />
        </label>
        <div className="row">
          <label>
            Importer comme
            <select value={type} onChange={(e) => setType(e.target.value as 'article' | 'page')}>
              <option value="article">Actualités</option>
              <option value="page">Pages</option>
            </select>
          </label>
          <label className="grow">
            Zone de contenu (sélecteur CSS, facultatif)
            <input value={selector} onChange={(e) => setSelector(e.target.value)} placeholder="Détection automatique (ex. .entry-content, main, article)" />
          </label>
        </div>
        <button className="primary" onClick={run} disabled={!!busy}>
          {busy && busy !== 'discover' ? busy : `Importer ${urls.split(/\s+/).filter(Boolean).length} adresse(s)`}
        </button>
      </div>

      {report && (
        <div className="panel">
          <h2>Rapport d’import</h2>
          <p>
            {report.imported.length} contenu(s) importé(s), {report.toCheck.length} à vérifier, {report.missingImages.length} image(s) manquante(s), {report.skipped.length} adresse(s) ignorée(s).
          </p>
          {report.imported.length > 0 && (
            <details open>
              <summary>Importés</summary>
              <ul>
                {report.imported.map((i) => (
                  <li key={i.contentId}>
                    <button className="link" onClick={() => go({ name: 'edit', id: i.contentId })}>
                      {i.title}
                    </button>{' '}
                    <small className="muted">{i.url}</small>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {report.toCheck.length > 0 && (
            <details>
              <summary>À vérifier à la main</summary>
              <ul>
                {report.toCheck.map((i, k) => (
                  <li key={k}>
                    {i.url} : {i.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {report.missingImages.length > 0 && (
            <details>
              <summary>Images manquantes</summary>
              <ul>
                {report.missingImages.map((i, k) => (
                  <li key={k}>
                    {i.src} <small className="muted">(page {i.page})</small>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {report.skipped.length > 0 && (
            <details>
              <summary>Ignorées</summary>
              <ul>
                {report.skipped.map((i, k) => (
                  <li key={k}>
                    {i.url} : {i.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  )
}
