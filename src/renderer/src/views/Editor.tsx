import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Content, Page, Taxonomy } from '@shared/model'
import { descendantIds, nextMenuOrder } from '@shared/menu'
import { validateContent, type RenderContext } from '@shared/blocks'
import { newId, slugify, stripHtml, suggestDescription } from '@shared/util'
import type { PublishResultDto, VersionInfo } from '@shared/api'
import { STATUS_LABELS, TYPE_LABELS, api, fmtDate, fromLocalInput, toLocalInput, useApp } from '../state'
import { BlockEditor } from '../components/BlockEditor'
import { HomeEditor } from '../components/HomeEditor'
import { MediaPicker } from '../components/MediaPicker'

const DEVICES = { desktop: { label: 'Ordinateur', width: 1280 }, tablet: { label: 'Tablette', width: 820 }, mobile: { label: 'Mobile', width: 390 } }

/** Historique local pour annuler / rétablir au niveau du contenu (structure des blocs, champs). */
function useHistory(initial: Content | null) {
  const [state, setState] = useState(initial)
  const past = useRef<Content[]>([])
  const future = useRef<Content[]>([])
  const last = useRef(0)
  const set = useCallback((next: Content) => {
    setState((prev) => {
      if (prev && Date.now() - last.current > 600) {
        past.current.push(prev)
        if (past.current.length > 100) past.current.shift()
        future.current = []
      }
      last.current = Date.now()
      return next
    })
  }, [])
  const undo = useCallback(() => {
    setState((cur) => {
      const p = past.current.pop()
      if (!p || !cur) return cur
      future.current.push(cur)
      last.current = 0
      return p
    })
  }, [])
  const redo = useCallback(() => {
    setState((cur) => {
      const f = future.current.pop()
      if (!f || !cur) return cur
      past.current.push(cur)
      last.current = 0
      return f
    })
  }, [])
  const reset = useCallback((c: Content) => {
    past.current = []
    future.current = []
    setState(c)
  }, [])
  return { state, set, undo, redo, reset, canUndo: () => past.current.length > 0, canRedo: () => future.current.length > 0 }
}

export function Editor({ id }: { id: string }) {
  const app = useApp()
  const { media, taxonomies, config, caps, reload, toast, go, contents, forms } = app
  const h = useHistory(null)
  const c = h.state
  const [saved, setSaved] = useState<'saved' | 'saving' | 'dirty'>('saved')
  const [tab, setTab] = useState<'edit' | 'preview'>('edit')
  const [previewMode, setPreviewMode] = useState<'template' | 'generic'>('template')
  const [device, setDevice] = useState<keyof typeof DEVICES>('desktop')
  const [preview, setPreview] = useState<{ url: string; hasTemplate: boolean } | null>(null)
  const [busy, setBusy] = useState('')
  const [progress, setProgress] = useState('')
  const [versions, setVersions] = useState<VersionInfo[] | null>(null)
  const [conflict, setConflict] = useState<Extract<PublishResultDto, { kind: 'conflict' }> | null>(null)
  const [coverPicker, setCoverPicker] = useState(false)
  const [scheduleAt, setScheduleAt] = useState('')
  const firstLoad = useRef(true)

  useEffect(() => {
    void api.contents.get(id).then((x) => {
      h.reset(x)
      setScheduleAt(toLocalInput(x.publishAt))
    })
    const offProgress = api.on('progress', setProgress)
    // Contenu modifié par l'assistant IA pendant qu'il est ouvert : on recharge la version enregistrée.
    const offExternal = api.on('external-change', (msg) => {
      const e = JSON.parse(msg) as { what: string; id?: string }
      if (e.what !== 'contents' || e.id !== id) return
      void api.contents.get(id).then((x) => {
        h.reset(x)
        setScheduleAt(toLocalInput(x.publishAt))
        setSaved('saved')
        toast('Ce contenu vient d’être modifié par l’assistant IA : version à jour affichée (l’ancienne est dans l’historique).', 'info')
      })
    })
    return () => {
      offProgress()
      offExternal()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // Enregistrement automatique (sans créer de version).
  useEffect(() => {
    if (!c) return
    if (firstLoad.current) {
      firstLoad.current = false
      return
    }
    setSaved('dirty')
    const t = setTimeout(async () => {
      setSaved('saving')
      await api.contents.autosave(c)
      setSaved('saved')
    }, 1200)
    return () => clearTimeout(t)
  }, [c])

  // Annuler / rétablir hors des zones de texte (le texte riche gère son propre historique).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.isContentEditable || ['INPUT', 'TEXTAREA'].includes(target.tagName)) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) h.redo()
        else h.undo()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        h.redo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [h])

  const ctx: RenderContext = useMemo(
    () => ({
      resolveMedia: (mid) => {
        const m = media.find((x) => x.id === mid)
        return m && { src: '', alt: m.alt, name: m.originalName, size: m.size, mime: m.mime }
      },
      resolveForm: (fid) => forms.find((f) => f.id === fid)
    }),
    [media, forms]
  )
  const issues = useMemo(() => (c ? validateContent(c, ctx) : []), [c, ctx])
  const issuesByBlock = useMemo(() => {
    const r: Record<string, string[]> = {}
    issues.forEach((i) => i.blockId && (r[i.blockId] ??= []).push(i.message))
    return r
  }, [issues])

  const refreshPreview = useCallback(async () => {
    if (!c) return
    const r = await api.preview.render(c, previewMode)
    setPreview({ url: r.url, hasTemplate: r.hasTemplate })
  }, [c, previewMode])

  useEffect(() => {
    if (tab !== 'preview') return
    const t = setTimeout(refreshPreview, 300)
    return () => clearTimeout(t)
  }, [tab, refreshPreview])

  if (!c) return <p>Chargement…</p>
  const update = (patch: Partial<Content>) => h.set({ ...c, ...patch } as Content)

  const saveVersion = async () => {
    const s = await api.contents.save(c, 'Enregistrement')
    h.reset(s)
    setSaved('saved')
    await reload()
    toast('Version enregistrée.', 'success')
  }

  const handleResult = async (r: PublishResultDto) => {
    switch (r.kind) {
      case 'published':
        h.reset(r.content)
        toast(r.content.status === 'draft' ? 'Brouillon envoyé au site.' : `Publié${r.url ? ` : ${r.url}` : ''}.`, 'success')
        break
      case 'scheduled-remote':
        h.reset(r.content)
        toast(`Programmé sur le site pour le ${fmtDate(r.content.publishAt)}. La publication aura lieu même si l’éditeur est fermé.`, 'success')
        break
      case 'scheduled-local':
        h.reset(r.content)
        toast(r.warning, 'info')
        break
      case 'invalid':
        toast('Publication impossible : ' + r.issues.filter((i) => i.level === 'error').map((i) => i.message).join(' '), 'error')
        break
      case 'conflict':
        setConflict(r)
        break
      case 'error':
        toast(`${r.step ? `Étape « ${r.step} » : ` : ''}${r.message}`, 'error')
        break
    }
    await reload()
  }

  const publish = async (status: 'draft' | 'scheduled' | 'published', force = false) => {
    setBusy(status)
    setProgress('')
    try {
      await api.contents.autosave(c)
      await handleResult(await api.publish.run({ contentId: c.id, status, publishAt: status === 'scheduled' ? fromLocalInput(scheduleAt) : undefined, force }))
    } finally {
      setBusy('')
      setProgress('')
    }
  }

  const cats = taxonomies.filter((t) => t.kind === 'category')
  const tags = taxonomies.filter((t) => t.kind === 'tag')
  const errors = issues.filter((i) => i.level === 'error')
  const bodyText = stripHtml(c.blocks.map((b) => (b.type === 'richtext' ? b.props.html : '')).join(' '))

  return (
    <div className="editor">
      <header className="editor-head">
        <button className="link" onClick={() => go({ name: 'list', type: c.type })}>
          ← {TYPE_LABELS[c.type].many}
        </button>
        <span className={`status ${c.status}`}>{STATUS_LABELS[c.status]}</span>
        <span className="muted save-state">{saved === 'saved' ? 'Enregistré sur ce poste' : saved === 'saving' ? 'Enregistrement…' : 'Modifications non enregistrées'}</span>
        <span className="spacer" />
        <button className="icon" onClick={h.undo} disabled={!h.canUndo()} title="Annuler (Ctrl+Z)">
          ↶
        </button>
        <button className="icon" onClick={h.redo} disabled={!h.canRedo()} title="Rétablir (Ctrl+Y)">
          ↷
        </button>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'edit'} className={tab === 'edit' ? 'on' : ''} onClick={() => setTab('edit')}>
            Édition
          </button>
          <button role="tab" aria-selected={tab === 'preview'} className={tab === 'preview' ? 'on' : ''} onClick={() => setTab('preview')}>
            Aperçu
          </button>
        </div>
        <button onClick={saveVersion}>Enregistrer une version</button>
        {caps?.remoteDrafts && (
          <button onClick={() => publish('draft')} disabled={!!busy} title="Envoie le brouillon au site, qui sert de référence commune">
            {busy === 'draft' ? 'Envoi…' : 'Partager le brouillon'}
          </button>
        )}
        <button className="primary" onClick={() => publish('published')} disabled={!!busy || errors.length > 0} title={errors.map((e) => e.message).join('\n')}>
          {busy === 'published' ? 'Publication…' : c.status === 'published' ? 'Mettre à jour' : 'Publier'}
        </button>
      </header>
      {progress && <div className="progress">{progress}</div>}

      <div className="editor-body">
        <div className="editor-main">
          {tab === 'edit' ? (
            <>
              <input className="title-input" value={c.title} onChange={(e) => update({ title: e.target.value, slug: c.remote ? c.slug : slugify(e.target.value) })} placeholder="Titre" aria-label="Titre" />
              {c.type === 'article' && (
                <textarea className="excerpt" value={c.excerpt} onChange={(e) => update({ excerpt: e.target.value } as Partial<Content>)} placeholder="Chapô (résumé affiché dans les listes)" rows={2} aria-label="Chapô" />
              )}
              {c.type === 'event' && <EventFields c={c} update={update} />}
              {c.type === 'page' && c.home ? (
                <HomeEditor blocks={c.blocks} onChange={(blocks) => update({ blocks })} issues={issuesByBlock} />
              ) : (
                <BlockEditor blocks={c.blocks} onChange={(blocks) => update({ blocks })} issues={issuesByBlock} />
              )}
            </>
          ) : (
            <div className="preview-wrap">
              <div className="row">
                <div className="seg">
                  {(Object.keys(DEVICES) as (keyof typeof DEVICES)[]).map((d) => (
                    <button key={d} className={device === d ? 'on' : ''} onClick={() => setDevice(d)}>
                      {DEVICES[d].label}
                    </button>
                  ))}
                </div>
                <select value={previewMode} onChange={(e) => setPreviewMode(e.target.value as 'template' | 'generic')} aria-label="Mode d’aperçu">
                  <option value="template">Gabarit du site</option>
                  <option value="generic">Thème générique</option>
                </select>
                {caps?.preview && (
                  <button
                    onClick={async () => {
                      setBusy('native')
                      const r = await api.preview.openNative(c)
                      setBusy('')
                      if (r.content) h.reset(r.content)
                      toast(r.message, r.ok ? 'success' : 'error')
                      await reload()
                    }}
                    disabled={!!busy}
                  >
                    Aperçu réel sur le site
                  </button>
                )}
                <button onClick={() => api.contents.exportHtml(c)}>Exporter en HTML</button>
                <button onClick={() => api.contents.exportPdf(c)}>Exporter en PDF</button>
              </div>
              {preview && !preview.hasTemplate && previewMode === 'template' && (
                <p className="muted">Aucun gabarit capturé : aperçu dans le thème générique. Capturez une page du site dans Réglages pour un rendu fidèle.</p>
              )}
              <div className="device" style={{ width: DEVICES[device].width }}>
                {preview && <iframe title="Aperçu" src={preview.url} sandbox="allow-scripts" />}
              </div>
            </div>
          )}
        </div>

        <aside className="editor-side">
          <section>
            <h3>Publication</h3>
            {c.remote?.url && (
              <p>
                <button className="link" onClick={() => window.api.openExternal(c.remote!.url!)}>
                  Voir sur le site
                </button>
                <br />
                <small className="muted">Dernier échange : {fmtDate(c.remote.modifiedAt)}</small>
              </p>
            )}
            <label>
              Programmer la publication
              <input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} />
            </label>
            {scheduleAt && caps && !caps.scheduling && <p className="warn small">Ce site ne sait pas programmer : l’éditeur doit être ouvert à l’heure prévue.</p>}
            <button onClick={() => publish('scheduled')} disabled={!scheduleAt || !!busy || errors.length > 0}>
              {busy === 'scheduled' ? 'Programmation…' : 'Programmer'}
            </button>
            <label>
              Dépublier automatiquement le
              <input type="datetime-local" value={toLocalInput(c.unpublishAt)} onChange={(e) => update({ unpublishAt: fromLocalInput(e.target.value) })} />
            </label>
            {c.status === 'published' && (
              <button
                className="danger"
                onClick={async () => {
                  const r = await api.publish.unpublish(c.id)
                  if (r.content) h.reset(r.content)
                  toast(r.message, r.ok ? 'success' : 'error')
                  await reload()
                }}
              >
                Dépublier
              </button>
            )}
            <button className="link" onClick={() => update({ status: 'archived' })}>
              Archiver
            </button>
          </section>

          {errors.length + issues.filter((i) => i.level === 'warning').length > 0 && (
            <section>
              <h3>À vérifier</h3>
              <ul className="issues">
                {issues.map((i, k) => (
                  <li key={k} className={i.level}>
                    {i.message}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {c.type === 'article' && (
            <>
              <section>
                <h3>Image de une</h3>
                {c.coverMediaId ? (
                  <div>
                    <img className="cover" src={api.media.url(media.find((m) => m.id === c.coverMediaId)!, 'vignette')} alt="" />
                    <button className="link danger" onClick={() => update({ coverMediaId: undefined } as Partial<Content>)}>
                      Retirer
                    </button>
                  </div>
                ) : (
                  <button onClick={() => setCoverPicker(true)}>Choisir une image</button>
                )}
              </section>
              <section>
                <h3>Catégorie principale et autres</h3>
                <TaxonomyPicker kind="category" all={cats} selected={c.categoryIds} onChange={(ids) => update({ categoryIds: ids } as Partial<Content>)} />
              </section>
              <section>
                <h3>Tags</h3>
                <TaxonomyPicker kind="tag" all={tags} selected={c.tagIds} onChange={(ids) => update({ tagIds: ids } as Partial<Content>)} />
              </section>
            </>
          )}
          {c.type === 'event' && (
            <section>
              <h3>Catégories</h3>
              <TaxonomyPicker kind="category" all={cats} selected={c.categoryIds} onChange={(ids) => update({ categoryIds: ids } as Partial<Content>)} />
            </section>
          )}
          {c.type === 'page' && c.home && (
            <section>
              <h3>Page d’accueil</h3>
              <p className="muted small">Publiée comme page d’accueil du site. Sa structure est fixe : seuls les médias et les textes se modifient.</p>
            </section>
          )}
          {c.type === 'page' && !c.home && <PageSection c={c} pages={contents.filter((p): p is Page => p.type === 'page')} update={update} />}

          <section>
            <h3>Référencement (SEO)</h3>
            <label>
              Adresse (slug)
              <input value={c.slug} onChange={(e) => update({ slug: slugify(e.target.value) })} />
            </label>
            <label>
              Titre SEO
              <input value={c.seo.title ?? ''} placeholder={c.title} onChange={(e) => update({ seo: { ...c.seo, title: e.target.value || undefined } })} />
            </label>
            <label>
              Méta-description <small className="muted">{(c.seo.description ?? '').length}/155</small>
              <textarea rows={3} value={c.seo.description ?? ''} placeholder={suggestDescription(c.type === 'article' && c.excerpt ? c.excerpt : bodyText)} onChange={(e) => update({ seo: { ...c.seo, description: e.target.value || undefined } })} />
            </label>
            {c.type === 'article' && (
              <label>
                Mots-clés (séparés par des virgules)
                <input value={c.keywords.join(', ')} onChange={(e) => update({ keywords: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) } as Partial<Content>)} />
              </label>
            )}
          </section>

          {config.multilingual && (
            <section>
              <h3>Langue et traductions</h3>
              <select value={c.locale} onChange={(e) => update({ locale: e.target.value })}>
                {config.locales.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
              {config.locales
                .filter((l) => l !== c.locale)
                .map((l) => {
                  const tid = c.translations[l]
                  const t = contents.find((x) => x.id === tid)
                  return (
                    <p key={l}>
                      {l} :{' '}
                      {t ? (
                        <button className="link" onClick={() => go({ name: 'edit', id: t.id })}>
                          {t.title || '(sans titre)'}
                        </button>
                      ) : (
                        <button
                          className="link"
                          onClick={async () => {
                            const tr = { ...structuredClone(c), id: newId('c'), locale: l, status: 'draft', remote: undefined, translations: { ...c.translations, [c.locale]: c.id }, title: `${c.title} (${l})` } as Content
                            await api.contents.save(tr, 'Traduction')
                            update({ translations: { ...c.translations, [l]: tr.id } })
                            await reload()
                          }}
                        >
                          Créer la traduction
                        </button>
                      )}
                    </p>
                  )
                })}
            </section>
          )}

          <section>
            <h3>Versions et partage</h3>
            <button onClick={async () => setVersions(await api.contents.versions(c.id))}>Historique (10 dernières)</button>
            <button onClick={() => api.contents.exportJson(c.id)}>Exporter en .json</button>
            {versions && versions.length > 0 && (
              <button
                onClick={async () => {
                  const n = await api.contents.exportVersionsHtml(c.id)
                  if (n) toast(`${n} version${n > 1 ? 's' : ''} enregistrée${n > 1 ? 's' : ''} en HTML.`, 'success')
                }}
              >
                Exporter toutes les versions en HTML
              </button>
            )}
            {versions && (
              <ul className="versions">
                {versions.map((v) => (
                  <li key={v.file}>
                    <span>
                      {fmtDate(v.savedAt)} {v.published && <span className="tag">publiée</span>}
                      <br />
                      <small className="muted">{v.label}</small>
                    </span>
                    <span className="version-actions">
                      <button
                        className="link"
                        onClick={async () => {
                          if (!confirm('Restaurer cette version ? La version actuelle reste dans l’historique.')) return
                          const r = await api.contents.restore(c.id, v.file)
                          h.reset(r)
                          setVersions(await api.contents.versions(c.id))
                        }}
                      >
                        Restaurer
                      </button>
                      <button
                        className="link"
                        title="Enregistrer cette version en page HTML lisible, pour la relecture"
                        onClick={async () => {
                          if (await api.contents.exportVersionHtml(c.id, v.file)) toast('Version enregistrée en HTML.', 'success')
                        }}
                      >
                        HTML
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {coverPicker && (
        <MediaPicker
          kind="image"
          onClose={() => setCoverPicker(false)}
          onPick={([mid]) => {
            update({ coverMediaId: mid } as Partial<Content>)
            setCoverPicker(false)
          }}
        />
      )}

      {conflict && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal">
            <h2>Le contenu a changé sur le site</h2>
            <p>
              Quelqu’un l’a modifié sur le site le {fmtDate(conflict.remoteModifiedAt)}, après votre dernier échange ({fmtDate(conflict.knownModifiedAt)}). Quelle version garder ?
            </p>
            <div className="row end">
              <button onClick={() => setConflict(null)}>Annuler</button>
              <button
                onClick={async () => {
                  setConflict(null)
                  if (!c.remote) return
                  const pulled = await api.sites.pull(c.type, c.remote.id)
                  h.reset(pulled)
                  toast('Version du site récupérée. Votre version précédente reste dans l’historique.', 'success')
                }}
              >
                Garder la version du site
              </button>
              <button
                className="primary"
                onClick={async () => {
                  setConflict(null)
                  await publish(c.status === 'draft' ? 'draft' : 'published', true)
                }}
              >
                Garder ma version et l’envoyer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Page parente et place dans le menu du site (B05). */
function PageSection({ c, pages, update }: { c: Page; pages: Page[]; update(p: Partial<Content>): void }) {
  const { go } = useApp()
  // Une page ne peut avoir pour parente ni elle-même ni l'une de ses sous-pages.
  const excluded = descendantIds(pages, c.id)
  return (
    <section>
      <h3>Section et menu</h3>
      <label>
        Page parente
        <select value={c.parentId ?? ''} onChange={(e) => update({ parentId: e.target.value || undefined } as Partial<Content>)}>
          <option value="">Aucune (premier niveau)</option>
          {pages
            .filter((p) => !excluded.has(p.id) && !p.home)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.title || '(sans titre)'}
              </option>
            ))}
        </select>
      </label>
      <label className="inline">
        <input
          type="checkbox"
          checked={!!c.menu?.show}
          onChange={(e) => update({ menu: { ...c.menu, show: e.target.checked, order: c.menu?.order ?? nextMenuOrder(pages.filter((p) => p.id !== c.id), c.parentId) } } as Partial<Content>)}
        />{' '}
        Afficher dans le menu du site
      </label>
      {c.menu?.show && (
        <label>
          Libellé dans le menu
          <input value={c.menu.label ?? ''} placeholder={c.title} onChange={(e) => update({ menu: { ...c.menu!, label: e.target.value || undefined } } as Partial<Content>)} />
        </label>
      )}
      <button className="link" onClick={() => go({ name: 'sections' })}>
        Voir l’arborescence et l’ordre du menu
      </button>
    </section>
  )
}

function EventFields({ c, update }: { c: Extract<Content, { type: 'event' }>; update(p: Partial<Content>): void }) {
  return (
    <div className="event-fields">
      <label className="inline">
        <input type="checkbox" checked={c.allDay} onChange={(e) => update({ allDay: e.target.checked } as Partial<Content>)} /> Journée entière
      </label>
      <label>
        Début
        <input type={c.allDay ? 'date' : 'datetime-local'} value={c.allDay ? toLocalInput(c.startAt).slice(0, 10) : toLocalInput(c.startAt)} onChange={(e) => update({ startAt: fromLocalInput(e.target.value) } as Partial<Content>)} />
      </label>
      <label>
        Fin
        <input type={c.allDay ? 'date' : 'datetime-local'} value={c.allDay ? toLocalInput(c.endAt).slice(0, 10) : toLocalInput(c.endAt)} onChange={(e) => update({ endAt: fromLocalInput(e.target.value) } as Partial<Content>)} />
      </label>
      <label>
        Lieu
        <input value={c.location ?? ''} onChange={(e) => update({ location: e.target.value } as Partial<Content>)} />
      </label>
      <label>
        Type d’événement
        <input value={c.eventType ?? ''} onChange={(e) => update({ eventType: e.target.value } as Partial<Content>)} placeholder="Conférence, atelier…" />
      </label>
      <label>
        Lien d’inscription
        <input value={c.registrationUrl ?? ''} onChange={(e) => update({ registrationUrl: e.target.value } as Partial<Content>)} placeholder="https://" />
      </label>
    </div>
  )
}

function TaxonomyPicker({ kind, all, selected, onChange }: { kind: 'category' | 'tag'; all: Taxonomy[]; selected: string[]; onChange(ids: string[]): void }) {
  const { reload, toast } = useApp()
  const [q, setQ] = useState('')
  const suggestions = q ? all.filter((t) => !selected.includes(t.id) && t.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : []
  const add = async () => {
    const name = q.trim()
    if (!name) return
    const existing = all.find((t) => t.slug === slugify(name))
    if (existing) onChange([...new Set([...selected, existing.id])])
    else {
      try {
        const t = await api.taxonomies.save({ id: newId('t'), kind, name, slug: slugify(name) })
        await reload()
        onChange([...selected, t.id])
      } catch (e) {
        toast((e as Error).message, 'error')
      }
    }
    setQ('')
  }
  return (
    <div className="taxo">
      <div className="chips">
        {selected.map((id, i) => {
          const t = all.find((x) => x.id === id)
          return (
            <span key={id} className={`chip ${kind === 'category' && i === 0 ? 'main' : ''}`} title={kind === 'category' && i === 0 ? 'Catégorie principale' : undefined}>
              {t?.name ?? '?'}
              <button aria-label="Retirer" onClick={() => onChange(selected.filter((x) => x !== id))}>
                ×
              </button>
            </span>
          )
        })}
      </div>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void add())}
        placeholder={kind === 'category' ? 'Ajouter une catégorie' : 'Ajouter un tag'}
        list={`dl-${kind}`}
      />
      {suggestions.length > 0 && (
        <div className="suggest">
          {suggestions.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                onChange([...selected, t.id])
                setQ('')
              }}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
