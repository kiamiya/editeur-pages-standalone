// Blocs écrits par une IA : schéma attendu, contrôle et normalisation avant enregistrement.
// L'IA envoie des blocs au même format que le dossier de projet (src/shared/model.ts) ; on vérifie
// chaque bloc, on complète les identifiants manquants et on nettoie le texte riche comme un collage.

import * as z from 'zod'
import type { Block, BlockType } from '@shared/model'
import { BLOCK_DEFINITIONS, ICONS } from '@shared/blocks'
import { newId } from '@shared/util'
import { sanitizeRichText } from '../importer/htmlToBlocks'

const id = z.string().optional()
const mediaId = z.string()

/** Propriétés de chaque type de bloc. Même forme que dans src/shared/model.ts. */
const PROPS: Record<BlockType, z.ZodType> = {
  richtext: z.object({ html: z.string() }),
  heading: z.object({ level: z.union([z.literal(2), z.literal(3), z.literal(4)]), text: z.string() }),
  image: z.object({
    mediaId,
    caption: z.string().optional(),
    alt: z.string().optional(),
    align: z.enum(['none', 'left', 'right', 'center', 'full']).optional(),
    format: z.string().optional(),
    link: z.string().optional()
  }),
  gallery: z.object({ mediaIds: z.array(mediaId), columns: z.union([z.literal(2), z.literal(3), z.literal(4)]), format: z.string().optional() }),
  carousel: z.object({
    items: z.array(z.object({ kind: z.enum(['image', 'video']), mediaId: z.string().optional(), url: z.string().optional(), caption: z.string().optional() })),
    autoplay: z.boolean(),
    interval: z.number().optional(),
    format: z.string().optional()
  }),
  embed: z.object({ url: z.string(), title: z.string().optional(), caption: z.string().optional() }),
  icon: z.object({ icon: z.enum(Object.keys(ICONS) as [string, ...string[]]), text: z.string().optional() }),
  file: z.object({ mediaId, label: z.string().optional() }),
  quote: z.object({ text: z.string(), author: z.string().optional(), role: z.string().optional() }),
  cta: z.object({ label: z.string(), href: z.string(), style: z.enum(['primary', 'secondary']) }),
  columns: z.object({ count: z.union([z.literal(2), z.literal(3)]) }),
  section: z.object({ background: z.string().optional(), zone: z.string().optional() }),
  form: z.object({ formId: z.string() }),
  share: z.object({ networks: z.array(z.enum(['linkedin', 'facebook', 'x', 'email'])), label: z.string().optional() })
}

const BLOCK_TYPES = Object.keys(PROPS) as [BlockType, ...BlockType[]]

/** Forme d'un bloc dans les paramètres d'un outil : le détail des propriétés est contrôlé ensuite, avec un message clair. */
export const blockInput: z.ZodType<{ id?: string; type: BlockType; props: Record<string, unknown>; children?: unknown[] }> = z.object({
  id,
  type: z.enum(BLOCK_TYPES),
  props: z.record(z.string(), z.unknown()),
  children: z.array(z.unknown()).optional()
})

export class BlockInputError extends Error {}

/** Contrôle et normalise une liste de blocs reçue d'une IA. Lève BlockInputError avec le chemin du bloc fautif. */
export function normalizeBlocks(input: unknown, path = 'blocs'): Block[] {
  if (!Array.isArray(input)) throw new BlockInputError(`${path} : une liste de blocs est attendue.`)
  const seen = new Set<string>()
  const walk = (list: unknown[], where: string, parent?: BlockType): Block[] =>
    list.map((raw, i) => {
      const at = `${where}[${i}]`
      const base = blockInput.safeParse(raw)
      if (!base.success) throw new BlockInputError(`${at} : ${z.prettifyError(base.error)}`)
      const { type } = base.data
      const props = PROPS[type].safeParse(base.data.props)
      if (!props.success) throw new BlockInputError(`${at} (${type}) : ${z.prettifyError(props.error)}`)
      if (parent === 'columns' && type !== 'section') throw new BlockInputError(`${at} : un bloc « columns » ne contient que des blocs « section » (une par colonne).`)
      let blockId = base.data.id?.trim() || newId('b')
      if (seen.has(blockId)) blockId = newId('b')
      seen.add(blockId)
      const block = { id: blockId, type, props: props.data } as Block
      if (type === 'richtext') (block.props as { html: string }).html = sanitizeRichText((block.props as { html: string }).html) || '<p></p>'
      if (type === 'columns') {
        const count = (block.props as { count: number }).count
        const children = base.data.children ?? []
        if (children.length !== count) throw new BlockInputError(`${at} : ${count} colonnes annoncées, ${children.length} blocs « section » fournis.`)
        block.children = walk(children, `${at}.children`, 'columns')
      } else if (type === 'section') block.children = walk(base.data.children ?? [], `${at}.children`, 'section')
      else if (base.data.children?.length) throw new BlockInputError(`${at} : seuls « columns » et « section » contiennent d'autres blocs.`)
      return block
    })
  return walk(input, path)
}

/** Même arborescence (identifiants et types) : sert à protéger les zones fixes de la page d'accueil. */
export function sameStructure(a: Block[], b: Block[]): boolean {
  if (a.length !== b.length) return false
  return a.every((x, i) => x.id === b[i].id && x.type === b[i].type && sameStructure(x.children ?? [], b[i].children ?? []))
}

/** Description du catalogue de blocs, renvoyée à l'IA par l'outil catalogue_blocs. */
export function blockCatalog() {
  const doc: Record<BlockType, { props: string; notes?: string; example: unknown }> = {
    richtext: {
      props: '{ html: string }',
      notes: 'Balises acceptées : p, br, strong, em, u, s, a (http, https, mailto, tel), ul, ol, li, blockquote, sub, sup, code, table, h2–h4. Le reste est retiré, ainsi que tout style.',
      example: { type: 'richtext', props: { html: '<p>Texte avec <strong>gras</strong> et <a href="https://exemple.fr">un lien</a>.</p>' } }
    },
    heading: { props: '{ level: 2 | 3 | 4, text: string }', notes: 'Le titre du contenu est le niveau 1 : commencer à 2 et ne pas sauter de niveau.', example: { type: 'heading', props: { level: 2, text: 'Intertitre' } } },
    image: {
      props: "{ mediaId, alt?, caption?, align?: 'none'|'left'|'right'|'center'|'full', format?: nom d'un format imposé, link? }",
      notes: 'mediaId vient de lister_medias. Texte alternatif obligatoire : celui de la médiathèque, ou alt pour le remplacer.',
      example: { type: 'image', props: { mediaId: 'm_xxx', align: 'center' } }
    },
    gallery: { props: '{ mediaIds: string[], columns: 2 | 3 | 4, format? }', example: { type: 'gallery', props: { mediaIds: ['m_a', 'm_b'], columns: 3 } } },
    carousel: {
      props: "{ items: { kind: 'image'|'video', mediaId?, url?, caption? }[], autoplay: boolean, interval?: secondes, format? }",
      notes: 'Vidéos : YouTube ou Vimeo uniquement (url).',
      example: { type: 'carousel', props: { items: [{ kind: 'image', mediaId: 'm_a' }, { kind: 'video', url: 'https://www.youtube.com/watch?v=xxxx' }], autoplay: false } }
    },
    embed: { props: '{ url, title?, caption? }', notes: 'YouTube ou Vimeo uniquement, chargée au clic.', example: { type: 'embed', props: { url: 'https://vimeo.com/123456' } } },
    icon: { props: `{ icon: ${Object.keys(ICONS).map((k) => `'${k}'`).join(' | ')}, text? }`, example: { type: 'icon', props: { icon: 'info', text: 'À savoir' } } },
    file: { props: '{ mediaId, label? }', notes: 'Document de la médiathèque (PDF, bureautique).', example: { type: 'file', props: { mediaId: 'm_doc', label: 'Programme (PDF)' } } },
    quote: { props: '{ text, author?, role? }', example: { type: 'quote', props: { text: 'Citation', author: 'Nom', role: 'Fonction' } } },
    cta: { props: "{ label, href, style: 'primary' | 'secondary' }", example: { type: 'cta', props: { label: 'S’inscrire', href: 'https://exemple.fr/inscription', style: 'primary' } } },
    columns: {
      props: '{ count: 2 | 3 }',
      notes: 'children : exactement `count` blocs « section », chacun avec ses propres children.',
      example: {
        type: 'columns',
        props: { count: 2 },
        children: [
          { type: 'section', props: {}, children: [{ type: 'richtext', props: { html: '<p>Gauche</p>' } }] },
          { type: 'section', props: {}, children: [{ type: 'richtext', props: { html: '<p>Droite</p>' } }] }
        ]
      }
    },
    section: { props: '{ background?, zone? }', notes: 'Conteneur : une colonne d’un bloc « columns », ou une zone de la page d’accueil (zone). Ne pas en créer ailleurs.', example: { type: 'section', props: {}, children: [] } },
    form: { props: '{ formId }', notes: 'formId vient de lister_formulaires. Les formulaires se conçoivent dans l’éditeur.', example: { type: 'form', props: { formId: 'f_xxx' } } },
    share: { props: "{ networks: ('linkedin'|'facebook'|'x'|'email')[], label? }", example: { type: 'share', props: { networks: ['linkedin', 'email'] } } }
  }
  return {
    format: 'Chaque bloc : { id?: string, type, props, children? }. Un id absent est attribué automatiquement ; garder les id existants pour modifier un bloc.',
    blocs: BLOCK_DEFINITIONS.map((d) => ({ type: d.type, libelle: d.label, besoins: d.needs, ...doc[d.type] })).concat([{ type: 'section', libelle: 'Colonne', besoins: ['B09'], ...doc.section }])
  }
}
