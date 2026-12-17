// Éditeur visuel par blocs (B09, B15) : ajout, déplacement (glisser-déposer ou flèches), duplication, suppression.
import { useState } from 'react'
import type { Block, BlockType, CarouselItem } from '@shared/model'
import { BLOCK_DEFINITIONS, ICONS, parseVideoUrl } from '@shared/blocks'
import { SHARE_NETWORKS, type ShareNetwork } from '@shared/share'
import { newId } from '@shared/util'
import { api, useApp } from '../state'
import { MediaPicker } from './MediaPicker'
import { RichText } from './RichText'

export type Picker = { kind: 'image' | 'document'; multiple?: boolean; onPick(ids: string[]): void } | null

function cloneWithNewIds(b: Block): Block {
  return { ...structuredClone(b), id: newId('b'), children: b.children?.map(cloneWithNewIds) }
}

export function BlockEditor({ blocks, onChange, issues }: { blocks: Block[]; onChange(b: Block[]): void; issues: Record<string, string[]> }) {
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [picker, setPicker] = useState<Picker>(null)

  const update = (i: number, b: Block) => onChange(blocks.map((x, j) => (j === i ? b : x)))
  const remove = (i: number) => onChange(blocks.filter((_, j) => j !== i))
  const move = (from: number, to: number) => {
    if (to < 0 || to >= blocks.length) return
    const next = [...blocks]
    const [b] = next.splice(from, 1)
    next.splice(to, 0, b)
    onChange(next)
  }
  const insert = (at: number, type: BlockType) => {
    const def = BLOCK_DEFINITIONS.find((d) => d.type === type)!
    const next = [...blocks]
    next.splice(at, 0, def.create())
    onChange(next)
  }

  return (
    <div className="blocks">
      {blocks.map((b, i) => (
        <div
          key={b.id}
          className={`block ${dragIndex === i ? 'dragging' : ''} ${issues[b.id] ? 'has-issue' : ''}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (dragIndex !== null && dragIndex !== i) move(dragIndex, i)
            setDragIndex(null)
          }}
        >
          <div className="block-bar">
            <span className="handle" draggable onDragStart={() => setDragIndex(i)} onDragEnd={() => setDragIndex(null)} title="Glisser pour déplacer" aria-hidden="true">
              ⠿
            </span>
            <span className="block-name">{BLOCK_DEFINITIONS.find((d) => d.type === b.type)?.label ?? b.type}</span>
            <span className="spacer" />
            <button className="icon" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label="Monter">
              ↑
            </button>
            <button className="icon" onClick={() => move(i, i + 1)} disabled={i === blocks.length - 1} aria-label="Descendre">
              ↓
            </button>
            <button className="icon" onClick={() => onChange([...blocks.slice(0, i + 1), cloneWithNewIds(b), ...blocks.slice(i + 1)])} aria-label="Dupliquer">
              ⧉
            </button>
            <button className="icon danger" onClick={() => remove(i)} aria-label="Supprimer le bloc">
              ✕
            </button>
          </div>
          {issues[b.id]?.map((m) => (
            <p key={m} className="issue">
              {m}
            </p>
          ))}
          <BlockFields block={b} onChange={(nb) => update(i, nb)} setPicker={setPicker} />
          <AddBlock onAdd={(t) => insert(i + 1, t)} compact />
        </div>
      ))}
      {blocks.length === 0 && <AddBlock onAdd={(t) => insert(0, t)} />}
      {picker && (
        <MediaPicker
          kind={picker.kind}
          multiple={picker.multiple}
          onClose={() => setPicker(null)}
          onPick={(ids) => {
            picker.onPick(ids)
            setPicker(null)
          }}
        />
      )}
    </div>
  )
}

function AddBlock({ onAdd, compact }: { onAdd(t: BlockType): void; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`add-block ${compact ? 'compact' : ''}`}>
      {!open ? (
        <button className="add" onClick={() => setOpen(true)} aria-label="Ajouter un bloc">
          + {compact ? '' : 'Ajouter un bloc'}
        </button>
      ) : (
        <div className="block-menu" role="menu">
          {BLOCK_DEFINITIONS.map((d) => (
            <button
              key={d.type}
              role="menuitem"
              onClick={() => {
                onAdd(d.type)
                setOpen(false)
              }}
            >
              {d.label}
            </button>
          ))}
          <button className="link" onClick={() => setOpen(false)}>
            Annuler
          </button>
        </div>
      )}
    </div>
  )
}

function MediaThumb({ id, format }: { id: string; format?: string }) {
  const { media } = useApp()
  const m = media.find((x) => x.id === id)
  if (!m) return <span className="muted">Aucune image</span>
  return <img className="thumb" src={api.media.url(m, format ?? 'vignette')} alt={m.alt} />
}

export function BlockFields({ block: b, onChange, setPicker }: { block: Block; onChange(b: Block): void; setPicker(p: Picker): void }) {
  const { media, config, forms, go } = useApp()
  const set = <P,>(patch: Partial<P>) => onChange({ ...b, props: { ...b.props, ...patch } } as Block)
  const formats = config.mediaFormats

  switch (b.type) {
    case 'richtext':
      return <RichText html={b.props.html} onChange={(html) => set({ html })} />
    case 'heading':
      return (
        <div className="row">
          <select value={b.props.level} onChange={(e) => set({ level: Number(e.target.value) })} aria-label="Niveau">
            <option value={2}>Titre 2</option>
            <option value={3}>Titre 3</option>
            <option value={4}>Titre 4</option>
          </select>
          <input className={`h${b.props.level} grow`} value={b.props.text} onChange={(e) => set({ text: e.target.value })} placeholder="Intertitre" />
        </div>
      )
    case 'image': {
      const m = media.find((x) => x.id === b.props.mediaId)
      return (
        <div className="row top">
          <button className="thumb-btn" onClick={() => setPicker({ kind: 'image', onPick: ([id]) => set({ mediaId: id }) })}>
            <MediaThumb id={b.props.mediaId} format={b.props.format} />
            <span>{b.props.mediaId ? 'Changer' : 'Choisir une image'}</span>
          </button>
          <div className="fields grow">
            <label>
              Texte alternatif {m && !m.alt && !b.props.alt && <strong className="warn">obligatoire</strong>}
              <input value={b.props.alt ?? m?.alt ?? ''} onChange={(e) => set({ alt: e.target.value })} placeholder="Décrivez l’image pour les personnes qui ne la voient pas" />
            </label>
            <label>
              Légende
              <input value={b.props.caption ?? ''} onChange={(e) => set({ caption: e.target.value })} />
            </label>
            <div className="row">
              <label>
                Placement
                <select value={b.props.align ?? 'none'} onChange={(e) => set({ align: e.target.value })}>
                  <option value="none">Dans le texte</option>
                  <option value="left">À gauche, texte autour</option>
                  <option value="right">À droite, texte autour</option>
                  <option value="center">Centrée</option>
                  <option value="full">Pleine largeur</option>
                </select>
              </label>
              <label>
                Format imposé
                <select value={b.props.format ?? ''} onChange={(e) => set({ format: e.target.value || undefined })}>
                  <option value="">Original</option>
                  {formats.map((f) => (
                    <option key={f.name} value={f.name}>
                      {f.label} ({f.width}×{f.height})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Lien (facultatif)
              <input value={b.props.link ?? ''} onChange={(e) => set({ link: e.target.value || undefined })} placeholder="https://" />
            </label>
          </div>
        </div>
      )
    }
    case 'gallery':
      return (
        <div className="fields">
          <div className="thumbs">
            {b.props.mediaIds.map((id, i) => (
              <div key={id + i} className="thumb-wrap">
                <MediaThumb id={id} />
                <button className="icon danger" aria-label="Retirer" onClick={() => set({ mediaIds: b.props.mediaIds.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              </div>
            ))}
            <button className="add-thumb" onClick={() => setPicker({ kind: 'image', multiple: true, onPick: (ids) => set({ mediaIds: [...b.props.mediaIds, ...ids] }) })}>
              + Photos
            </button>
          </div>
          <label>
            Colonnes
            <select value={b.props.columns} onChange={(e) => set({ columns: Number(e.target.value) })}>
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
            </select>
          </label>
        </div>
      )
    case 'carousel': {
      const items = b.props.items
      const setItems = (next: CarouselItem[]) => set({ items: next })
      return (
        <div className="fields">
          {items.map((it, i) => (
            <div key={i} className="row">
              {it.kind === 'image' ? <MediaThumb id={it.mediaId ?? ''} /> : <input className="grow" value={it.url ?? ''} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} placeholder="Adresse YouTube ou Vimeo" />}
              <input placeholder="Légende" value={it.caption ?? ''} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, caption: e.target.value } : x)))} />
              <button className="icon danger" aria-label="Retirer" onClick={() => setItems(items.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          ))}
          <div className="row">
            <button onClick={() => setPicker({ kind: 'image', multiple: true, onPick: (ids) => setItems([...items, ...ids.map((id) => ({ kind: 'image' as const, mediaId: id }))]) })}>+ Photos</button>
            <button onClick={() => setItems([...items, { kind: 'video', url: '' }])}>+ Vidéo</button>
            <label className="inline">
              <input type="checkbox" checked={b.props.autoplay} onChange={(e) => set({ autoplay: e.target.checked })} /> Défilement automatique
            </label>
            {b.props.autoplay && (
              <label className="inline">
                toutes les <input type="number" min={2} max={30} value={b.props.interval ?? 5} onChange={(e) => set({ interval: Number(e.target.value) })} style={{ width: 60 }} /> s
              </label>
            )}
          </div>
        </div>
      )
    }
    case 'embed': {
      const v = parseVideoUrl(b.props.url)
      return (
        <div className="fields">
          <label>
            Adresse de la vidéo YouTube ou Vimeo
            <input value={b.props.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://www.youtube.com/watch?v=…" />
          </label>
          {b.props.url && !v && <p className="issue">Adresse non reconnue : seules YouTube et Vimeo sont acceptées.</p>}
          {v && <p className="muted">Vidéo {v.provider === 'youtube' ? 'YouTube' : 'Vimeo'} reconnue. Elle ne sera chargée qu’au clic du visiteur.</p>}
          <label>
            Titre (lu par les lecteurs d’écran)
            <input value={b.props.title ?? ''} onChange={(e) => set({ title: e.target.value })} />
          </label>
          <label>
            Légende
            <input value={b.props.caption ?? ''} onChange={(e) => set({ caption: e.target.value })} />
          </label>
        </div>
      )
    }
    case 'icon':
      return (
        <div className="row">
          <select value={b.props.icon} onChange={(e) => set({ icon: e.target.value })} aria-label="Icône">
            {Object.entries(ICONS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d={ICONS[b.props.icon]?.path} />
          </svg>
          <input className="grow" value={b.props.text ?? ''} onChange={(e) => set({ text: e.target.value })} placeholder="Texte associé" />
        </div>
      )
    case 'quote':
      return (
        <div className="fields">
          <textarea value={b.props.text} onChange={(e) => set({ text: e.target.value })} placeholder="Texte cité" rows={3} />
          <div className="row">
            <input value={b.props.author ?? ''} onChange={(e) => set({ author: e.target.value })} placeholder="Auteur" />
            <input value={b.props.role ?? ''} onChange={(e) => set({ role: e.target.value })} placeholder="Fonction" />
          </div>
        </div>
      )
    case 'cta':
      return (
        <div className="row">
          <input value={b.props.label} onChange={(e) => set({ label: e.target.value })} placeholder="Libellé" />
          <input className="grow" value={b.props.href} onChange={(e) => set({ href: e.target.value })} placeholder="https://" />
          <select value={b.props.style} onChange={(e) => set({ style: e.target.value })}>
            <option value="primary">Principal</option>
            <option value="secondary">Secondaire</option>
          </select>
        </div>
      )
    case 'file': {
      const m = media.find((x) => x.id === b.props.mediaId)
      return (
        <div className="row">
          <button onClick={() => setPicker({ kind: 'document', onPick: ([id]) => set({ mediaId: id }) })}>{m ? m.originalName : 'Choisir un document'}</button>
          <input className="grow" value={b.props.label ?? ''} onChange={(e) => set({ label: e.target.value })} placeholder="Nom affiché (facultatif)" />
        </div>
      )
    }
    case 'columns': {
      const cols = b.children ?? []
      const setCount = (count: 2 | 3) => {
        const next = [...cols]
        while (next.length < count) next.push({ id: newId('b'), type: 'section', props: {}, children: [] })
        onChange({ ...b, props: { count }, children: next.slice(0, count) })
      }
      return (
        <div>
          <select value={b.props.count} onChange={(e) => setCount(Number(e.target.value) as 2 | 3)} aria-label="Nombre de colonnes">
            <option value={2}>2 colonnes</option>
            <option value={3}>3 colonnes</option>
          </select>
          <div className={`columns-edit cols-${b.props.count}`}>
            {cols.map((col, i) => (
              <div key={col.id} className="column">
                <BlockEditor
                  blocks={col.children ?? []}
                  issues={{}}
                  onChange={(children) => onChange({ ...b, children: cols.map((c, j) => (j === i ? { ...c, children } : c)) })}
                />
              </div>
            ))}
          </div>
        </div>
      )
    }
    case 'section':
      return null
    case 'form': {
      const f = forms.find((x) => x.id === b.props.formId)
      return (
        <div className="row">
          <select className="grow" value={b.props.formId} onChange={(e) => set({ formId: e.target.value })} aria-label="Formulaire">
            <option value="">Choisir un formulaire…</option>
            {forms.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          {f && <span className="muted small">{f.fields.length} champ(s), réponses envoyées à {f.recipient || '(adresse à renseigner)'}</span>}
          <button className="link" onClick={() => go({ name: 'forms' })}>
            {forms.length ? 'Gérer les formulaires' : 'Créer un formulaire'}
          </button>
        </div>
      )
    }
    case 'share': {
      const toggle = (id: ShareNetwork, on: boolean) =>
        set({ networks: SHARE_NETWORKS.map((n) => n.id).filter((k) => (k === id ? on : b.props.networks.includes(k))) })
      return (
        <div className="fields">
          <div className="row" role="group" aria-label="Réseaux proposés">
            {SHARE_NETWORKS.map((n) => (
              <label key={n.id}>
                <input type="checkbox" checked={b.props.networks.includes(n.id)} onChange={(e) => toggle(n.id, e.target.checked)} /> {n.label}
              </label>
            ))}
          </div>
          <input value={b.props.label ?? ''} onChange={(e) => set({ label: e.target.value })} placeholder="Texte affiché (par défaut : Partager)" />
          <p className="muted">Simples liens : aucun cookie n'est déposé avant le clic du visiteur. Rien n'est publié sur les comptes du client.</p>
        </div>
      )
    }
  }
}
