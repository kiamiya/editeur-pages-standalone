import { useMemo, useState } from 'react'
import type { Article, Content, ContentType, EventContent, Page } from '@shared/model'
import { newId } from '@shared/util'
import type { RemoteItemDto } from '@shared/api'
import { newHomePage } from '@shared/home'
import { STATUS_LABELS, TYPE_LABELS, api, fmtDate, useApp } from '../state'

export function newContent(type: ContentType, locale: string): Content {
  const now = new Date().toISOString()
  const base = { id: newId('c'), title: '', slug: '', locale, translations: {}, status: 'draft' as const, seo: {}, createdAt: now, updatedAt: now, blocks: [] }
  if (type === 'article') return { ...base, type, excerpt: '', categoryIds: [], tagIds: [], keywords: [] } as Article
  if (type === 'event') {
    const start = new Date()
    start.setDate(start.getDate() + 7)
    start.setHours(18, 0, 0, 0)
    const end = new Date(start.getTime() + 2 * 3600_000)
    return { ...base, type, startAt: start.toISOString(), endAt: end.toISOString(), allDay: false, categoryIds: [] } as EventContent
  }
  return { ...base, type } as Page
}

export function ContentList({ type }: { type: ContentType }) {
  const { contents, taxonomies, config, go, reload, toast, caps } = useApp()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [category, setCategory] = useState('')
  const [locale, setLocale] = useState('')
  const [remote, setRemote] = useState<RemoteItemDto[] | null>(null)
  const [loadingRemote, setLoadingRemote] = useState(false)

  const list = useMemo(
    () =>
      contents.filter((c) => {
        if (c.type !== type) return false
        if (status && c.status !== status) return false
        if (locale && c.locale !== locale) return false
        if (category && !('categoryIds' in c && c.categoryIds.includes(category))) return false
        if (search && !c.title.toLowerCase().includes(search.toLowerCase())) return false
        return true
      }),
    [contents, type, status, category, search, locale]
  )
  const cats = taxonomies.filter((t) => t.kind === 'category')
  const catName = (c: Content) => ('categoryIds' in c ? c.categoryIds.map((id) => cats.find((t) => t.id === id)?.name).filter(Boolean).join(', ') : '')

  const create = async () => {
    const c = await api.contents.save(newContent(type, config.defaultLocale), 'Création')
    await reload()
    go({ name: 'edit', id: c.id })
  }

  const loadRemote = async () => {
    setLoadingRemote(true)
    try {
      setRemote(await api.sites.listRemote(type))
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setLoadingRemote(false)
    }
  }

  const pull = async (it: RemoteItemDto) => {
    try {
      const c = await api.sites.pull(type, it.id)
      await reload()
      toast(`« ${c.title} » récupéré depuis le site.`, 'success')
      go({ name: 'edit', id: c.id })
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  return (
    <section>
      <header className="page-head">
        <h1>{TYPE_LABELS[type].many}</h1>
        <div className="row">
          <button
            onClick={async () => {
              const c = await api.contents.importJson().catch((e) => (toast(e.message, 'error'), null))
              if (c) {
                await reload()
                toast('Contenu importé.', 'success')
              }
            }}
          >
            Importer un fichier .json
          </button>
          {caps?.pull && (
            <button onClick={loadRemote} disabled={loadingRemote}>
              {loadingRemote ? 'Chargement…' : 'Contenus du site'}
            </button>
          )}
          {type === 'event' && <button onClick={() => api.contents.exportIcs()}>Exporter l’agenda (.ics)</button>}
          {type === 'page' && (
            <button
              onClick={async () => {
                // Une seule page d'accueil par langue (B10).
                const existing = contents.find((c) => c.type === 'page' && c.home && c.locale === config.defaultLocale)
                if (existing) return go({ name: 'edit', id: existing.id })
                const c = await api.contents.save(newHomePage(config.defaultLocale), 'Création')
                await reload()
                go({ name: 'edit', id: c.id })
              }}
            >
              Page d’accueil
            </button>
          )}
          <button className="primary" onClick={create}>
            Ajouter
          </button>
        </div>
      </header>

      <div className="filters">
        <input type="search" placeholder="Rechercher un titre" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher" />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
          <option value="">Tous les statuts</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {type !== 'page' && (
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Catégorie">
            <option value="">Toutes les catégories</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        {config.multilingual && (
          <select value={locale} onChange={(e) => setLocale(e.target.value)} aria-label="Langue">
            <option value="">Toutes les langues</option>
            {config.locales.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        )}
      </div>

      {list.length === 0 ? (
        <p className="empty">Aucun contenu. Cliquez sur « Ajouter » pour commencer.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Titre</th>
              <th>Statut</th>
              {type !== 'page' && <th>Catégorie</th>}
              <th>{type === 'event' ? 'Date' : 'Publication'}</th>
              <th>Modifié</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id}>
                <td>
                  <button className="link strong" onClick={() => go({ name: 'edit', id: c.id })}>
                    {c.title || '(sans titre)'}
                  </button>
                  {config.multilingual && <span className="tag">{c.locale}</span>}
                  {c.type === 'page' && c.home && <span className="tag">page d’accueil</span>}
                </td>
                <td>
                  <span className={`status ${c.status}`}>{STATUS_LABELS[c.status]}</span>
                </td>
                {type !== 'page' && <td>{catName(c)}</td>}
                <td>{c.type === 'event' ? fmtDate(c.startAt) : fmtDate(c.publishAt ?? c.remote?.publishedAt)}</td>
                <td>{fmtDate(c.updatedAt)}</td>
                <td className="actions">
                  <button
                    className="link"
                    onClick={async () => {
                      await api.contents.duplicate(c.id)
                      await reload()
                    }}
                  >
                    Dupliquer
                  </button>
                  <button
                    className="link danger"
                    onClick={async () => {
                      if (!confirm(`Supprimer « ${c.title || 'sans titre'} » de ce poste ? Le contenu publié sur le site n’est pas supprimé.`)) return
                      await api.contents.remove(c.id)
                      await reload()
                    }}
                  >
                    Supprimer
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {remote && (
        <section className="panel">
          <h2>Sur le site</h2>
          <p className="muted">Le site sert de référence commune : récupérez un brouillon partagé par un collègue, ou la dernière version d’un contenu avant de le modifier.</p>
          <table className="table">
            <thead>
              <tr>
                <th>Titre</th>
                <th>Statut</th>
                <th>Modifié sur le site</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {remote.map((it) => (
                <tr key={it.id}>
                  <td>{it.title || '(sans titre)'}</td>
                  <td>{STATUS_LABELS[it.status] ?? it.status}</td>
                  <td>{fmtDate(it.modifiedAt)}</td>
                  <td className="actions">
                    <button className="link" onClick={() => pull(it)}>
                      {it.localId ? 'Mettre à jour la copie locale' : 'Récupérer'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </section>
  )
}
