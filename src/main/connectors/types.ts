// Contrat commun des connecteurs (voir « Contrat d'un connecteur » dans l'architecture v2).
// Un connecteur traduit le modèle de l'éditeur vers une plateforme. On en ajoute un sans toucher à l'éditeur.

import type { Content, ContentStatus, ContentType, OutputFormat, RemoteRef, Taxonomy } from '@shared/model'

export interface Capabilities {
  contentTypes: ContentType[]
  taxonomies: boolean
  /** Le site garde des brouillons : sert de référence commune entre postes. */
  remoteDrafts: boolean
  /** La plateforme publie seule à la date prévue, même éditeur fermé. */
  scheduling: boolean
  outputs: OutputFormat[]
  preview: boolean
  /** Le connecteur sait lister et récupérer des contenus (reprise, brouillons partagés). */
  pull: boolean
}

export interface RemoteItem {
  id: string
  type: ContentType
  title: string
  status: ContentStatus
  url?: string
  modifiedAt?: string
  date?: string
}

export interface MediaUpload {
  /** Identifiant local du média, pour la déduplication. */
  localId: string
  path: string
  fileName: string
  mime: string
  alt: string
  caption?: string
  sha256: string
}

/** Contenu prêt à envoyer : HTML calculé, médias et taxonomies déjà traduits en références distantes. */
export interface OutgoingContent {
  content: Content
  html: string
  /** Blocs avec les URL distantes des médias (format « blocs »). */
  blocksJson: unknown
  output: OutputFormat
  remoteCategoryIds: string[]
  remoteTagIds: string[]
  /** Image de une, identifiant distant. */
  remoteCoverId?: string
  remoteCoverUrl?: string
  /** Page parente, identifiant distant. */
  remoteParentId?: string
  /** Pages (B05) : place dans la navigation. */
  menu?: { show: boolean; label: string; order?: number }
  /** Page d'accueil du site (B10). */
  isHome?: boolean
  seo: { title: string; description: string; imageUrl?: string }
  /** Adresse publique du contenu quand elle est connue (balises de partage, B12). */
  pageUrl?: string
  /** Catégories et tags lisibles, pour les filtres du site (B13). */
  terms?: { categories: OutgoingTerm[]; tags: OutgoingTerm[] }
  /** Date de publication retenue (ISO), pour le filtre par date (B13). */
  date?: string
}

export interface OutgoingTerm {
  id: string
  name: string
  slug: string
}

/** Entrée du menu du site (B05), dans l'ordre d'affichage. */
export interface MenuItemOut {
  /** Identifiant local de la page. */
  localId: string
  /** Identifiant de la page sur le site (absent si elle n'est pas encore publiée). */
  remoteId?: string
  label: string
  url?: string
  children: MenuItemOut[]
}

export interface PushOptions {
  status: ContentStatus
  publishAt?: string
}

export interface ConnectorContext {
  fetch: typeof fetch
  log?: (msg: string) => void
}

export interface Connector {
  describe(): Capabilities
  /** Teste l'accès et renvoie le nom du compte utilisé. */
  connect(): Promise<{ account: string }>
  listRemote(type: ContentType, opts?: { status?: ContentStatus | 'any'; search?: string }): Promise<RemoteItem[]>
  pull(type: ContentType, id: string): Promise<PulledContent>
  uploadMedia(file: MediaUpload): Promise<RemoteRef>
  upsertTaxonomy(term: Taxonomy): Promise<RemoteRef>
  push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef>
  previewUrl(content: Content): Promise<string | undefined>
  /** Date de modification distante actuelle, pour la détection de conflits. */
  remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined>
  unpublish(type: ContentType, id: string): Promise<void>
  delete(type: ContentType, id: string): Promise<void>
  /** Facultatif (B05) : menus de navigation existants sur le site. */
  listMenus?(): Promise<{ id: string; name: string }[]>
  /**
   * Facultatif (B05) : met à jour le menu de navigation du site. `managedRemoteIds` liste toutes les pages
   * gérées par l'éditeur : une entrée du menu qui pointe vers l'une d'elles sans figurer dans `items` est retirée ;
   * les autres entrées (liens ajoutés à la main sur le site) ne sont pas touchées. Renvoie un compte rendu lisible.
   */
  syncMenu?(items: MenuItemOut[], managedRemoteIds: string[]): Promise<string>
}

export interface PulledContent {
  id: string
  type: ContentType
  title: string
  slug: string
  html: string
  status: ContentStatus
  excerpt?: string
  date?: string
  modifiedAt?: string
  url?: string
  categoryRemoteIds?: string[]
  tagRemoteIds?: string[]
  /** Événements : dates, lieu et inscription lus sur le site. */
  event?: { startAt: string; endAt: string; allDay: boolean; location?: string; registrationUrl?: string }
}

export class ConnectorError extends Error {
  constructor(
    message: string,
    readonly step?: string,
    readonly status?: number
  ) {
    super(message)
  }
}

/** Appel HTTP JSON avec message d'erreur lisible en français. HTTPS imposé (sauf localhost, pour les tests). */
export async function httpJson<T>(ctx: ConnectorContext, url: string, init: RequestInit & { step?: string } = {}): Promise<{ data: T; headers: Headers }> {
  const u = new URL(url)
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname))
    throw new ConnectorError(`Connexion refusée : ${u.origin} n'est pas en HTTPS.`, init.step)
  let res: Response
  try {
    res = await ctx.fetch(url, init)
  } catch (e) {
    throw new ConnectorError(`Site injoignable (${u.host}) : ${(e as Error).message}`, init.step)
  }
  const text = await res.text()
  let data: unknown = undefined
  try {
    data = text ? JSON.parse(text) : undefined
  } catch {
    /* réponse non JSON */
  }
  if (!res.ok) {
    const msg = (data as { message?: string } | undefined)?.message ?? text.slice(0, 200)
    const hint =
      res.status === 401 || res.status === 403
        ? ' Vérifiez l’identifiant et le mot de passe d’application, et les droits du compte sur le site.'
        : res.status === 404
          ? ' Adresse de l’API introuvable.'
          : ''
    throw new ConnectorError(`Erreur ${res.status} du site : ${stripTags(msg)}.${hint}`, init.step, res.status)
  }
  return { data: data as T, headers: res.headers }
}

function stripTags(s: string) {
  return s.replace(/<[^>]*>/g, '').trim()
}
