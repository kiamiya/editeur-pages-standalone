// Médiathèque (B02, B03, B04, B11) : import par glisser-déposer, dossiers, recherche, point focal, remplacement.
import { useMemo, useState } from 'react'
import type { Media } from '@shared/model'
import { formatBytes } from '@shared/util'
import { api, fmtDate, useApp } from '../state'

export function MediaLibraryView() {
  const { media, reload, toast, config } = useApp()
  const [q, setQ] = useState('')
  const [folder, setFolder] = useState('')
  const [kind, setKind] = useState<'' | 'image' | 'document'>('')
  const [selected, setSelected] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const folders = useMemo(() => [...new Set(media.map((m) => m.folder).filter(Boolean))] as string[], [media])
  const list = media.filter(
    (m) => (!kind || m.kind === kind) && (!folder || m.folder === folder) && (!q || `${m.originalName} ${m.alt} ${m.caption ?? ''}`.toLowerCase().includes(q.toLowerCase()))
  )
  const current = media.find((m) => m.id === selected)

  const report = (r: { imported: Media[]; errors: string[] }) => {
    r.errors.forEach((e) => toast(e, 'error'))
    if (r.imported.length) toast(`${r.imported.length} fichier(s) importé(s).`, 'success')
  }

  return (
    <section
      className={`media-view ${over ? 'drop' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        e.preventDefault()
        setOver(false)
        const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f))
        report(await api.media.importPaths(paths, folder || undefined))
        await reload()
      }}
    >
      <header className="page-head">
        <h1>Médiathèque</h1>
        <div className="row">
          <button
            className="primary"
            onClick={async () => {
              report(await api.media.importDialog(folder || undefined))
              await reload()
            }}
          >
            Importer des fichiers
          </button>
        </div>
      </header>
      <p className="muted">Glissez-déposez vos images et documents ici (20 Mo maximum par fichier). Les images sont recadrées aux formats imposés au moment de la publication : {config.mediaFormats.map((f) => `${f.label} ${f.width}×${f.height}`).join(', ')}.</p>
      <div className="filters">
        <input type="search" placeholder="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value as '' | 'image' | 'document')}>
          <option value="">Images et documents</option>
          <option value="image">Images</option>
          <option value="document">Documents</option>
        </select>
        <select value={folder} onChange={(e) => setFolder(e.target.value)}>
          <option value="">Tous les dossiers</option>
          {folders.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </div>
      <div className="media-layout">
        <div className="media-grid">
          {list.map((m) => (
            <button key={m.id} className={`media-tile ${selected === m.id ? 'selected' : ''}`} onClick={() => setSelected(m.id)}>
              {m.kind === 'image' ? <img src={api.media.url(m, 'vignette')} alt="" /> : <span className="doc-icon">{m.originalName.split('.').pop()?.toUpperCase()}</span>}
              <span className="name">{m.originalName}</span>
              {m.kind === 'image' && !m.alt && <span className="warn">Texte alternatif manquant</span>}
            </button>
          ))}
          {list.length === 0 && <p className="empty">Aucun fichier.</p>}
        </div>
        {current && <MediaDetails key={current.id} m={current} folders={folders} onClose={() => setSelected(null)} />}
      </div>
    </section>
  )
}

function MediaDetails({ m, folders, onClose }: { m: Media; folders: string[]; onClose(): void }) {
  const { reload, toast, config } = useApp()
  const [draft, setDraft] = useState({ alt: m.alt, caption: m.caption ?? '', credit: m.credit ?? '', folder: m.folder ?? '' })
  const [focal, setFocal] = useState(m.focalPoint ?? { x: 0.5, y: 0.5 })
  const save = async () => {
    await api.media.update(m.id, { ...draft, folder: draft.folder || undefined, focalPoint: focal })
    await reload()
    toast('Média enregistré.', 'success')
  }
  return (
    <aside className="media-details">
      <div className="row between">
        <h2>Détails</h2>
        <button className="link" onClick={onClose}>
          Fermer
        </button>
      </div>
      {m.kind === 'image' ? (
        <div
          className="focal"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
            setFocal({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height })
          }}
          title="Cliquez sur la zone importante de l’image : les recadrages la garderont visible"
        >
          <img src={api.media.url(m)} alt={m.alt} />
          <span className="focal-dot" style={{ left: `${focal.x * 100}%`, top: `${focal.y * 100}%` }} />
        </div>
      ) : (
        <p className="doc-icon big">{m.originalName.split('.').pop()?.toUpperCase()}</p>
      )}
      <p className="muted small">
        {m.originalName} · {formatBytes(m.size)} {m.width && `· ${m.width}×${m.height}`} · importé le {fmtDate(m.createdAt, false)}
      </p>
      {m.kind === 'image' && (
        <>
          <p className="small">Point focal : cliquez sur l’image. Aperçu des formats :</p>
          <div className="formats">
            {config.mediaFormats.map((f) => (
              <figure key={f.name}>
                <img src={api.media.url({ ...m, sha256: m.sha256 + focal.x + focal.y }, f.name)} alt="" style={{ aspectRatio: `${f.width}/${f.height}` }} />
                <figcaption>{f.label}</figcaption>
              </figure>
            ))}
          </div>
        </>
      )}
      <label>
        Texte alternatif {m.kind === 'image' && <strong className="warn">{draft.alt ? '' : 'obligatoire'}</strong>}
        <input value={draft.alt} onChange={(e) => setDraft({ ...draft, alt: e.target.value })} />
      </label>
      <label>
        Légende
        <input value={draft.caption} onChange={(e) => setDraft({ ...draft, caption: e.target.value })} />
      </label>
      <label>
        Crédit
        <input value={draft.credit} onChange={(e) => setDraft({ ...draft, credit: e.target.value })} />
      </label>
      <label>
        Dossier
        <input value={draft.folder} list="folders" onChange={(e) => setDraft({ ...draft, folder: e.target.value })} />
        <datalist id="folders">
          {folders.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </label>
      <div className="row">
        <button className="primary" onClick={save}>
          Enregistrer
        </button>
        <button
          onClick={async () => {
            const r = await api.media.replace(m.id).catch((e) => (toast(e.message, 'error'), null))
            if (r) {
              await reload()
              toast('Fichier remplacé : les contenus qui l’utilisent affichent le nouveau fichier.', 'success')
            }
          }}
        >
          Remplacer le fichier
        </button>
        <button
          className="danger"
          onClick={async () => {
            if (!confirm('Supprimer ce fichier de la médiathèque ? Les contenus qui l’utilisent afficheront un bloc vide.')) return
            await api.media.remove(m.id)
            onClose()
            await reload()
          }}
        >
          Supprimer
        </button>
      </div>
    </aside>
  )
}
