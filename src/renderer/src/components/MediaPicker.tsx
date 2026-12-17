import { useState } from 'react'
import type { Media, MediaKind } from '@shared/model'
import { formatBytes } from '@shared/util'
import { api, useApp } from '../state'

export function MediaPicker({ kind, multiple, onPick, onClose }: { kind: MediaKind; multiple?: boolean; onPick(ids: string[]): void; onClose(): void }) {
  const { media, reload, toast } = useApp()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string[]>([])
  const list = media.filter((m) => m.kind === kind && (!q || `${m.originalName} ${m.alt} ${m.folder ?? ''}`.toLowerCase().includes(q.toLowerCase())))

  const importNew = async () => {
    const r = await api.media.importDialog()
    r.errors.forEach((e) => toast(e, 'error'))
    await reload()
    if (r.imported.length) setSel((s) => (multiple ? [...s, ...r.imported.map((m) => m.id)] : [r.imported[0].id]))
  }
  const toggle = (m: Media) => setSel((s) => (multiple ? (s.includes(m.id) ? s.filter((x) => x !== m.id) : [...s, m.id]) : [m.id]))

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Choisir dans la médiathèque">
      <div className="modal wide">
        <header className="row between">
          <h2>{kind === 'image' ? 'Choisir une image' : 'Choisir un document'}</h2>
          <button className="link" onClick={onClose}>
            Fermer
          </button>
        </header>
        <div className="row">
          <input type="search" placeholder="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
          <button onClick={importNew}>Importer depuis le poste…</button>
        </div>
        <div className={kind === 'image' ? 'media-grid' : 'doc-list'}>
          {list.map((m) => (
            <button key={m.id} className={`media-tile ${sel.includes(m.id) ? 'selected' : ''}`} onClick={() => toggle(m)} onDoubleClick={() => onPick([m.id])}>
              {m.kind === 'image' ? <img src={api.media.url(m, 'vignette')} alt="" /> : <span className="doc-icon">{m.originalName.split('.').pop()?.toUpperCase()}</span>}
              <span className="name">{m.originalName}</span>
              {m.kind === 'image' && !m.alt && <span className="warn">Texte alternatif manquant</span>}
              {m.kind === 'document' && <span className="muted">{formatBytes(m.size)}</span>}
            </button>
          ))}
          {list.length === 0 && <p className="empty">Aucun fichier. Importez-en depuis votre poste.</p>}
        </div>
        <footer className="row end">
          <button onClick={onClose}>Annuler</button>
          <button className="primary" disabled={!sel.length} onClick={() => onPick(sel)}>
            Insérer {sel.length > 1 ? `(${sel.length})` : ''}
          </button>
        </footer>
      </div>
    </div>
  )
}
