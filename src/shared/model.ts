// Modèle de données de l'éditeur : format du dossier de projet ET format d'échange avec les connecteurs.
// Voir « Architecture et contrat d'API v2 », section Modèle de données.

import type { ShareProps } from './share'
import type { AnalyticsConfig } from './analytics'

export type ContentStatus = 'draft' | 'scheduled' | 'published' | 'archived'
export type ContentType = 'article' | 'page' | 'event'

/** Lien avec le site cible, mis à jour à chaque publication ou récupération. */
export interface RemoteRef {
  id: string
  url?: string
  /** Date de modification distante connue lors du dernier échange (ISO). Sert à détecter les conflits. */
  modifiedAt?: string
  publishedAt?: string
  /** Empreinte du contenu local publié (contenus) ou du fichier (médias). */
  hash?: string
}

export interface Seo {
  title?: string
  description?: string
  shareImageId?: string
}

// ---------- Blocs ----------

export type BlockType =
  | 'section'
  | 'columns'
  | 'richtext'
  | 'heading'
  | 'image'
  | 'gallery'
  | 'carousel'
  | 'embed'
  | 'icon'
  | 'file'
  | 'quote'
  | 'cta'
  | 'form'
  | 'share'

export interface BlockBase<T extends BlockType, P> {
  id: string
  type: T
  props: P
  children?: Block[]
}

export type RichTextBlock = BlockBase<'richtext', { html: string }>
export type HeadingBlock = BlockBase<'heading', { level: 2 | 3 | 4; text: string }>
export type ImageBlock = BlockBase<
  'image',
  {
    mediaId: string
    caption?: string
    /** Remplace le texte alternatif de la médiathèque si renseigné. */
    alt?: string
    align?: 'none' | 'left' | 'right' | 'center' | 'full'
    format?: string
    link?: string
  }
>
export type GalleryBlock = BlockBase<'gallery', { mediaIds: string[]; columns: 2 | 3 | 4; format?: string }>
export interface CarouselItem {
  kind: 'image' | 'video'
  mediaId?: string
  url?: string
  caption?: string
}
/** format : format imposé des images (« galerie » par défaut, « bandeau » sur la page d'accueil). */
export type CarouselBlock = BlockBase<'carousel', { items: CarouselItem[]; autoplay: boolean; interval?: number; format?: string }>
export type EmbedBlock = BlockBase<'embed', { url: string; title?: string; caption?: string }>
export type IconBlock = BlockBase<'icon', { icon: string; text?: string }>
export type FileBlock = BlockBase<'file', { mediaId: string; label?: string }>
export type QuoteBlock = BlockBase<'quote', { text: string; author?: string; role?: string }>
export type CtaBlock = BlockBase<'cta', { label: string; href: string; style: 'primary' | 'secondary' }>
export type ColumnsBlock = BlockBase<'columns', { count: 2 | 3 }>
/** zone : zone fixe de la page d'accueil (B10), absente pour une section ordinaire. */
export type SectionBlock = BlockBase<'section', { background?: string; zone?: string }>
/** Insère un formulaire conçu dans l'éditeur (B07). */
export type FormBlock = BlockBase<'form', { formId: string }>
/** Partage social (B12). */
export type ShareBlock = BlockBase<'share', ShareProps>

export type Block =
  | RichTextBlock
  | HeadingBlock
  | ImageBlock
  | GalleryBlock
  | CarouselBlock
  | EmbedBlock
  | IconBlock
  | FileBlock
  | QuoteBlock
  | CtaBlock
  | ColumnsBlock
  | SectionBlock
  | FormBlock
  | ShareBlock

// ---------- Contenus ----------

interface ContentBase {
  id: string
  type: ContentType
  title: string
  slug: string
  locale: string
  /** Traductions liées : locale -> id du contenu. */
  translations: Record<string, string>
  status: ContentStatus
  /** Date de publication souhaitée (programmation), ISO. */
  publishAt?: string
  /** Date de dépublication programmée, ISO. */
  unpublishAt?: string
  seo: Seo
  remote?: RemoteRef
  /** URL d'origine sur l'ancien site (reprise), utile pour les redirections. */
  importedFrom?: string
  updatedAt: string
  createdAt: string
}

export interface Article extends ContentBase {
  type: 'article'
  excerpt: string
  coverMediaId?: string
  /** Catégorie principale en premier. */
  categoryIds: string[]
  tagIds: string[]
  keywords: string[]
  blocks: Block[]
}

/** Place d'une page dans la navigation du site (B05). */
export interface PageMenu {
  show: boolean
  /** Libellé dans le menu, s'il diffère du titre. */
  label?: string
  /** Ordre parmi les pages de même niveau (croissant). */
  order?: number
}

export interface Page extends ContentBase {
  type: 'page'
  parentId?: string
  menu?: PageMenu
  /** Page d'accueil (B10) : zones fixes, seuls médias et textes sont modifiables. */
  home?: boolean
  blocks: Block[]
}

export interface EventContent extends ContentBase {
  type: 'event'
  startAt: string
  endAt: string
  allDay: boolean
  location?: string
  eventType?: string
  registrationUrl?: string
  categoryIds: string[]
  blocks: Block[]
}

export type Content = Article | Page | EventContent

export interface Taxonomy {
  id: string
  kind: 'category' | 'tag'
  name: string
  slug: string
  description?: string
  parentId?: string
  order?: number
  remote?: RemoteRef
}

export type MediaKind = 'image' | 'document'

export interface Media {
  id: string
  kind: MediaKind
  /** Chemin relatif au dossier medias/ du projet. */
  file: string
  originalName: string
  mime: string
  size: number
  width?: number
  height?: number
  alt: string
  caption?: string
  credit?: string
  folder?: string
  /** Point focal en pourcentage (0–1), utilisé pour les recadrages. */
  focalPoint?: { x: number; y: number }
  sha256: string
  /** Formats dérivés générés : nom du format -> chemin relatif. */
  variants: Record<string, string>
  remote?: RemoteRef
  /** Envois par format, pour ne pas renvoyer une variante déjà présente. */
  remoteVariants?: Record<string, RemoteRef>
  createdAt: string
}

// ---------- Projet ----------

export interface MediaFormat {
  name: string
  label: string
  width: number
  height: number
  /** cover = recadré au ratio, contain = image entière dans le cadre. */
  fit: 'cover' | 'contain'
  /** Poids visé en Ko (qualité ajustée pour s'en approcher). */
  maxKb?: number
}

/** Outils branchables. Seuls wordpress, rest et static publient au lot 1 ; les autres se configurent déjà (voir shared/catalog.ts). */
export type ConnectorKind = 'wordpress' | 'rest' | 'static' | 'joomla' | 'drupal' | 'headless' | 'shopify' | 'wix' | 'webflow' | 'squarespace'
export type OutputFormat = 'html' | 'blocks'

export interface SiteConfig {
  id: string
  name: string
  baseUrl: string
  connector: ConnectorKind
  output: OutputFormat
  /** Paramètres propres au connecteur (jamais de secret ici). */
  settings: Record<string, unknown>
  /** Clé du secret dans le coffre local (mot de passe d'application, jeton…). Par défaut « site:<id> » (voir secretKeyOf). */
  secretKey?: string
  template?: TemplateConfig
}

export interface TemplateConfig {
  /** URL de la page modèle capturée, par type de contenu. */
  sourceUrl: Partial<Record<ContentType, string>>
  /** Sélecteur CSS de la zone de contenu. */
  contentSelector: Partial<Record<ContentType, string>>
  capturedAt?: string
}

export interface ProjectConfig {
  schema: 1
  name: string
  locales: string[]
  defaultLocale: string
  multilingual: boolean
  sites: SiteConfig[]
  activeSiteId?: string
  /** Statistiques Google Analytics du site ; la clé d'accès est dans le coffre du poste. */
  analytics?: AnalyticsConfig
  mediaFormats: MediaFormat[]
  /** Charte : couleurs et tailles autorisées dans l'éditeur. */
  theme: {
    colors: { name: string; value: string }[]
    fontSizes: { name: string; value: string }[]
    fontFamily?: string
  }
}

export const DEFAULT_MEDIA_FORMATS: MediaFormat[] = [
  { name: 'logo', label: 'Logo', width: 200, height: 200, fit: 'contain', maxKb: 60 },
  { name: 'une', label: 'Image de une', width: 1200, height: 675, fit: 'cover', maxKb: 250 },
  { name: 'vignette', label: 'Vignette', width: 400, height: 300, fit: 'cover', maxKb: 80 },
  { name: 'bandeau', label: "Bandeau d'accueil", width: 1920, height: 640, fit: 'cover', maxKb: 400 },
  { name: 'galerie', label: 'Galerie', width: 1200, height: 900, fit: 'cover', maxKb: 250 }
]

export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const MAX_VERSIONS = 10

export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg'] as const
export const DOCUMENT_EXTENSIONS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'txt', 'csv'] as const

export function newProjectConfig(name: string): ProjectConfig {
  return {
    schema: 1,
    name,
    locales: ['fr'],
    defaultLocale: 'fr',
    multilingual: false,
    sites: [],
    mediaFormats: DEFAULT_MEDIA_FORMATS,
    theme: {
      colors: [
        { name: 'Principale', value: '#1d4ed8' },
        { name: 'Texte', value: '#111827' },
        { name: 'Discrète', value: '#6b7280' }
      ],
      fontSizes: [
        { name: 'Petit', value: '0.875rem' },
        { name: 'Normal', value: '1rem' },
        { name: 'Grand', value: '1.25rem' }
      ]
    }
  }
}

/** Clé du secret d'un outil branché dans le coffre du poste. */
export function secretKeyOf(site: Pick<SiteConfig, 'id' | 'secretKey'>): string {
  return site.secretKey ?? `site:${site.id}`
}
