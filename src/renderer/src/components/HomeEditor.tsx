// Page d'accueil (B10) : zones fixes. Seuls les médias et les textes se modifient ; pas d'ajout,
// de suppression ni de déplacement de blocs, la structure reste celle du site (hypothèse H3).
import { useState, type ReactNode } from 'react'
import type { Block } from '@shared/model'
import { BLOCK_DEFINITIONS } from '@shared/blocks'
import { HOME_ZONES } from '@shared/home'
import { BlockFields, type Picker } from './BlockEditor'
import { MediaPicker } from './MediaPicker'

const LEAF_LABELS: Partial<Record<Block['type'], string>> = {
  carousel: 'Images et vidéos',
  heading: 'Titre',
  richtext: 'Texte',
  cta: 'Bouton (facultatif : laissez le libellé vide pour le masquer)',
  image: 'Image'
}

export function HomeEditor({ blocks, onChange, issues }: { blocks: Block[]; onChange(b: Block[]): void; issues: Record<string, string[]> }) {
  const [picker, setPicker] = useState<Picker>(null)

  /** Remplace un bloc, où qu'il soit dans l'arbre. */
  const replace = (list: Block[], nb: Block): Block[] =>
    list.map((b) => (b.id === nb.id ? nb : b.children ? { ...b, children: replace(b.children, nb) } : b))
  const setBlock = (nb: Block) => onChange(replace(blocks, nb))

  const leaf = (b: Block) => (
    <div key={b.id} className={`home-field ${issues[b.id] ? 'has-issue' : ''}`}>
      <div className="home-field__label">{LEAF_LABELS[b.type] ?? BLOCK_DEFINITIONS.find((d) => d.type === b.type)?.label ?? b.type}</div>
      {issues[b.id]?.map((m) => (
        <p key={m} className="issue">
          {m}
        </p>
      ))}
      <BlockFields block={b} onChange={setBlock} setPicker={setPicker} />
    </div>
  )

  const render = (b: Block): ReactNode => {
    if (b.type === 'columns')
      return (
        <div key={b.id} className={`columns-edit cols-${b.props.count}`}>
          {(b.children ?? []).map((col, i) => (
            <div key={col.id} className="column">
              <div className="home-field__label strong">Encart {i + 1}</div>
              {(col.children ?? []).map(render)}
            </div>
          ))}
        </div>
      )
    if (b.type === 'section') return <div key={b.id}>{(b.children ?? []).map(render)}</div>
    return leaf(b)
  }

  return (
    <div className="home-editor">
      <p className="muted">
        Page d’accueil : la mise en page est celle du site. Vous modifiez ici les images, les vidéos et les textes de chaque zone.
      </p>
      {blocks.map((zone) => {
        const z = zone.type === 'section' && zone.props.zone ? HOME_ZONES[zone.props.zone] : undefined
        return (
          <section key={zone.id} className="home-zone panel">
            <h2>{z?.label ?? 'Zone'}</h2>
            {z && <p className="muted small">{z.help}</p>}
            {zone.type === 'section' ? (zone.children ?? []).map(render) : leaf(zone)}
          </section>
        )
      })}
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
