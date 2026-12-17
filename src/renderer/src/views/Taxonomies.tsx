// Catégories d'actualités (B01) et tags (B14) : création, modification, ordre, fusion des doublons.
import { useState } from 'react'
import type { Taxonomy } from '@shared/model'
import { newId, slugify } from '@shared/util'
import { api, useApp } from '../state'

export function Taxonomies() {
  return (
    <section>
      <header className="page-head">
        <h1>Catégories et tags</h1>
      </header>
      <p className="muted">Les catégories organisent les actualités (une catégorie principale par actualité). Les tags servent à la navigation du site. Les filtres affichés aux visiteurs sont ceux du site.</p>
      <div className="two-cols">
        <TaxonomyTable kind="category" />
        <TaxonomyTable kind="tag" />
      </div>
    </section>
  )
}

function TaxonomyTable({ kind }: { kind: 'category' | 'tag' }) {
  const { taxonomies, contents, reload, toast } = useApp()
  const list = taxonomies.filter((t) => t.kind === kind).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
  const [editing, setEditing] = useState<Taxonomy | null>(null)
  const [merge, setMerge] = useState<{ from: string; into: string } | null>(null)
  const usage = (id: string) => contents.filter((c) => ('categoryIds' in c && c.categoryIds.includes(id)) || (c.type === 'article' && c.tagIds.includes(id))).length

  const save = async () => {
    if (!editing?.name.trim()) return
    try {
      await api.taxonomies.save({ ...editing, slug: editing.slug || slugify(editing.name) })
      setEditing(null)
      await reload()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  return (
    <div className="panel">
      <div className="row between">
        <h2>{kind === 'category' ? 'Catégories' : 'Tags'}</h2>
        <button onClick={() => setEditing({ id: newId('t'), kind, name: '', slug: '', order: list.length })}>Ajouter</button>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Nom</th>
            <th>Adresse</th>
            <th>Contenus</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td className="muted">{t.slug}</td>
              <td>{usage(t.id)}</td>
              <td className="actions">
                <button className="link" onClick={() => setEditing(t)}>
                  Modifier
                </button>
                <button className="link" onClick={() => setMerge({ from: t.id, into: list.find((x) => x.id !== t.id)?.id ?? '' })} disabled={list.length < 2}>
                  Fusionner
                </button>
                <button
                  className="link danger"
                  onClick={async () => {
                    if (!confirm(`Supprimer « ${t.name} » ? Elle sera retirée de ${usage(t.id)} contenu(s) sur ce poste.`)) return
                    await api.taxonomies.remove(t.id)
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
      {editing && (
        <div className="fields card">
          <label>
            Nom
            <input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value, slug: editing.remote ? editing.slug : slugify(e.target.value) })} />
          </label>
          <label>
            Adresse (slug)
            <input value={editing.slug} onChange={(e) => setEditing({ ...editing, slug: slugify(e.target.value) })} />
          </label>
          {kind === 'category' && (
            <>
              <label>
                Description
                <textarea rows={2} value={editing.description ?? ''} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
              </label>
              <label>
                Ordre d’affichage
                <input type="number" value={editing.order ?? 0} onChange={(e) => setEditing({ ...editing, order: Number(e.target.value) })} />
              </label>
            </>
          )}
          <div className="row end">
            <button onClick={() => setEditing(null)}>Annuler</button>
            <button className="primary" onClick={save}>
              Enregistrer
            </button>
          </div>
        </div>
      )}
      {merge && (
        <div className="fields card">
          <p>
            Fusionner « {list.find((t) => t.id === merge.from)?.name} » dans :
            <select value={merge.into} onChange={(e) => setMerge({ ...merge, into: e.target.value })}>
              {list.filter((t) => t.id !== merge.from).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </p>
          <div className="row end">
            <button onClick={() => setMerge(null)}>Annuler</button>
            <button
              className="primary"
              onClick={async () => {
                await api.taxonomies.merge(merge.from, merge.into)
                setMerge(null)
                await reload()
                toast('Fusion effectuée sur ce poste. Pensez à republier les contenus concernés.', 'success')
              }}
            >
              Fusionner
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
