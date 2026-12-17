// Connecteur Wix (lot 3) : articles du blog Wix (Wix Blog), via les API REST www.wixapis.com.
// Authentification : clé d'API créée dans le gestionnaire de clés API du compte Wix + identifiant du site.
// Limites de la plateforme (vérifiées en décembre 2026) :
//  - pas d'API d'écriture des pages statiques d'un site Wix : seules les publications du blog sont gérées ;
//  - le blog stocke le texte au format Ricos : le HTML de l'éditeur est converti par l'API Ricos de Wix,
//    qui accepte 10 000 caractères par appel (le HTML est découpé entre éléments de premier niveau).
import { promises as fs } from 'node:fs'
import type { Content, ContentStatus, ContentType, RemoteRef, Taxonomy } from '@shared/model'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError, httpJson } from './types'

export const WIX_API = 'https://www.wixapis.com'
const RICOS_PLUGINS = ['HEADING', 'LINK', 'IMAGE', 'GALLERY', 'VIDEO', 'DIVIDER', 'TABLE', 'CODE_BLOCK', 'HTML', 'FILE', 'LINK_BUTTON', 'TEXT_COLOR', 'TEXT_HIGHLIGHT', 'INDENT', 'VERTICAL_EMBED']
const RICOS_MAX = 10_000

export interface WixSettings {
  /** Adresse publique du site (informative, pour les liens). */
  baseUrl: string
  /** Identifiant du site (GUID), visible dans l'URL du tableau de bord Wix. */
  siteId: string
  /** Identifiant du membre auteur des articles (GUID) : obligatoire pour l'API Blog avec une clé d'API. */
  memberId: string
}

interface WixDraftPost {
  id: string
  title?: string
  excerpt?: string
  status?: string
  editedDate?: string
  firstPublishedDate?: string
  seoSlug?: string
  url?: { base?: string; path?: string }
  richContent?: unknown
  categoryIds?: string[]
  tagIds?: string[]
}

const STATUS_FROM_WIX: Record<string, ContentStatus> = { PUBLISHED: 'published', SCHEDULED: 'scheduled', UNPUBLISHED: 'draft', IN_REVIEW: 'draft' }

/** Découpe un HTML en morceaux de taille limitée, sans couper un élément de premier niveau. */
export function splitHtml(html: string, max = RICOS_MAX): string[] {
  if (html.length <= max) return [html]
  const parts: string[] = []
  // Éléments de premier niveau : on suit la profondeur des balises ouvrantes et fermantes.
  const re = /<\/?([a-zA-Z][\w-]*)[^>]*?(\/?)>/g
  const voids = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr', 'area', 'col', 'embed', 'track', 'param', 'base'])
  let depth = 0
  let start = 0
  const units: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const tag = m[1].toLowerCase()
    const closing = m[0].startsWith('</')
    const selfClosing = m[2] === '/' || voids.has(tag)
    if (closing) depth--
    else if (!selfClosing) depth++
    if (depth <= 0) {
      depth = 0
      units.push(html.slice(start, re.lastIndex))
      start = re.lastIndex
    }
  }
  if (start < html.length) units.push(html.slice(start))
  let cur = ''
  for (const u of units) {
    if (u.length > max) throw new ConnectorError(`Un bloc dépasse ${max} caractères une fois converti en HTML : Wix ne peut pas le recevoir en une fois. Scindez-le dans l’éditeur.`, 'Conversion du contenu pour Wix')
    if (cur.length + u.length > max) {
      parts.push(cur)
      cur = ''
    }
    cur += u
  }
  if (cur.trim()) parts.push(cur)
  return parts
}

export class WixConnector implements Connector {
  constructor(
    private s: WixSettings,
    private apiKey: string,
    private ctx: ConnectorContext
  ) {}

  describe(): Capabilities {
    return { contentTypes: ['article'], taxonomies: true, remoteDrafts: true, scheduling: true, outputs: ['html'], preview: false, pull: true }
  }

  private async call<T>(method: string, path: string, step: string, body?: unknown): Promise<T> {
    if (!this.s.siteId) throw new ConnectorError('Identifiant du site Wix manquant dans les réglages.', step)
    if (!this.apiKey) throw new ConnectorError('Clé d’API Wix manquante : renseignez-la dans les réglages du site.', step)
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: this.apiKey, 'wix-site-id': this.s.siteId }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    try {
      return (await httpJson<T>(this.ctx, WIX_API + path, { method, step, headers, body: body === undefined ? undefined : JSON.stringify(body) })).data
    } catch (e) {
      if (e instanceof ConnectorError && (e.status === 401 || e.status === 403))
        throw new ConnectorError(`Wix refuse l’accès (${e.status}) : vérifiez la clé d’API, ses autorisations (Blog, Médias) et l’identifiant du site.`, step, e.status)
      if (e instanceof ConnectorError && e.status === 428)
        throw new ConnectorError('L’application Wix Blog n’est pas installée sur ce site.', step, e.status)
      throw e
    }
  }

  private ensureArticle(type: ContentType): void {
    if (type !== 'article')
      throw new ConnectorError('Wix n’ouvre pas les pages statiques ni les événements à l’écriture par API : seuls les articles de blog sont publiés sur Wix.')
  }

  private ref(p: WixDraftPost): RemoteRef {
    const url = p.url?.base ? p.url.base.replace(/\/+$/, '') + (p.url.path ?? '') : undefined
    return { id: p.id, url, modifiedAt: p.editedDate }
  }

  async connect() {
    if (!this.s.memberId) throw new ConnectorError('Identifiant du membre auteur manquant : l’API Blog de Wix l’exige pour créer des articles.', 'Connexion')
    const d = await this.call<{ properties?: { siteDisplayName?: string; businessName?: string } }>('GET', '/site-properties/v4/properties', 'Connexion')
    return { account: d?.properties?.siteDisplayName || d?.properties?.businessName || 'site Wix' }
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    this.ensureArticle(type)
    const items: RemoteItem[] = []
    for (let offset = 0; offset < 10_000; offset += 100) {
      const d = await this.call<{ draftPosts?: WixDraftPost[]; metaData?: { total?: number } }>('GET', `/blog/v3/draft-posts?paging.limit=100&paging.offset=${offset}&fieldsets=URL`, 'Liste des contenus du site')
      const list = d?.draftPosts ?? []
      for (const p of list) {
        const status = STATUS_FROM_WIX[p.status ?? ''] ?? 'draft'
        if (opts.status && opts.status !== 'any' && opts.status !== status) continue
        if (opts.search && !(p.title ?? '').toLowerCase().includes(opts.search.toLowerCase())) continue
        items.push({ id: p.id, type: 'article', title: p.title ?? '', status, url: this.ref(p).url, modifiedAt: p.editedDate, date: p.firstPublishedDate })
      }
      if (list.length < 100 || (d.metaData?.total !== undefined && offset + 100 >= d.metaData.total)) break
    }
    return items
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    this.ensureArticle(type)
    const d = await this.call<{ draftPost: WixDraftPost }>('GET', `/blog/v3/draft-posts/${encodeURIComponent(id)}?fieldsets=RICH_CONTENT&fieldsets=URL`, 'Récupération')
    const p = d.draftPost
    let html = ''
    if (p.richContent) {
      const conv = await this.call<{ html?: string }>('POST', '/ricos/v1/ricos-document/convert/from-ricos', 'Conversion du contenu Wix', { document: p.richContent, targetFormat: 'HTML' })
      html = conv?.html ?? ''
    }
    return {
      id: p.id, type: 'article', title: p.title ?? '', slug: p.seoSlug ?? '', html, status: STATUS_FROM_WIX[p.status ?? ''] ?? 'draft',
      excerpt: p.excerpt, date: p.firstPublishedDate, modifiedAt: p.editedDate, url: this.ref(p).url, categoryRemoteIds: p.categoryIds, tagRemoteIds: p.tagIds
    }
  }

  /** Gestionnaire de médias : URL d'envoi signée, puis PUT du fichier. */
  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const step = `Envoi du média ${file.fileName}`
    const g = await this.call<{ uploadUrl: string }>('POST', '/site-media/v1/files/generate-upload-url', step, { mimeType: file.mime, fileName: file.fileName })
    if (!g?.uploadUrl) throw new ConnectorError('Wix n’a pas fourni d’adresse d’envoi.', step)
    const sep = g.uploadUrl.includes('?') ? '&' : '?'
    const { data } = await httpJson<{ file?: { id: string; url: string } }>(this.ctx, `${g.uploadUrl}${sep}filename=${encodeURIComponent(file.fileName)}`, {
      method: 'PUT', step, headers: { 'Content-Type': file.mime }, body: new Uint8Array(await fs.readFile(file.path))
    })
    if (!data?.file?.id) throw new ConnectorError('Réponse de Wix sans identifiant de fichier.', step)
    return { id: data.file.id, url: data.file.url }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    const step = `${term.kind === 'category' ? 'Catégorie' : 'Tag'} « ${term.name} »`
    if (term.kind === 'tag') {
      // Create Tag renvoie le tag existant s'il porte déjà ce libellé.
      const d = await this.call<{ tag: { id: string } }>('POST', '/blog/v3/tags', step, { label: term.name, slug: term.slug })
      return { id: d.tag.id }
    }
    try {
      const d = await this.call<{ category: { id: string } }>('GET', `/blog/v3/categories/slugs/${encodeURIComponent(term.slug)}`, step)
      if (d?.category?.id) return { id: d.category.id }
    } catch (e) {
      if (!(e instanceof ConnectorError && e.status === 404)) throw e
    }
    const d = await this.call<{ category: { id: string } }>('POST', '/blog/v3/categories', step, { category: { label: term.name.slice(0, 35), slug: term.slug, description: term.description } })
    return { id: d.category.id }
  }

  private async toRicos(html: string): Promise<unknown> {
    const nodes: unknown[] = []
    for (const part of splitHtml(html)) {
      const d = await this.call<{ document: { nodes?: unknown[] } }>('POST', '/ricos/v1/ricos-document/convert/to-ricos', 'Conversion du contenu pour Wix', { html: part, options: { plugins: RICOS_PLUGINS } })
      nodes.push(...(d?.document?.nodes ?? []))
    }
    return { nodes, metadata: { version: 1 } }
  }

  /** Article Wix (exposé pour les tests). */
  async buildDraft(out: OutgoingContent): Promise<Record<string, unknown>> {
    const c = out.content
    const seoTags: unknown[] = []
    if (out.seo.title) seoTags.push({ type: 'title', children: out.seo.title, custom: false, disabled: false })
    if (out.seo.description) seoTags.push({ type: 'meta', props: { name: 'description', content: out.seo.description }, custom: false, disabled: false })
    if (out.seo.imageUrl) seoTags.push({ type: 'meta', props: { property: 'og:image', content: out.seo.imageUrl }, custom: false, disabled: false })
    return {
      title: c.title,
      memberId: this.s.memberId,
      richContent: await this.toRicos(out.html),
      excerpt: c.type === 'article' && c.excerpt ? c.excerpt.slice(0, 500) : undefined,
      seoSlug: c.slug,
      language: c.locale?.slice(0, 5) || undefined,
      categoryIds: out.remoteCategoryIds.slice(0, 10),
      tagIds: out.remoteTagIds.slice(0, 30),
      ...(seoTags.length ? { seoData: { tags: seoTags } } : {}),
      ...(out.remoteCoverId ? { media: { wixMedia: { image: { id: out.remoteCoverId } }, displayed: true, custom: true } } : {})
    }
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    this.ensureArticle(out.content.type)
    const step = 'Envoi du contenu'
    if (opts.status === 'scheduled' && !opts.publishAt) throw new ConnectorError('Date de publication manquante pour la programmation.', step)
    const draftPost = await this.buildDraft(out)
    const existing = out.content.remote?.id
    let post: WixDraftPost
    if (!existing) {
      const d = await this.call<{ draftPost: WixDraftPost }>('POST', '/blog/v3/draft-posts', step, { draftPost, publish: opts.status === 'published', fieldsets: ['URL'] })
      post = d.draftPost
      if (opts.status === 'scheduled') {
        const s = await this.call<{ draftPost: WixDraftPost }>('PATCH', `/blog/v3/draft-posts/${encodeURIComponent(post.id)}`, step, {
          draftPost: { id: post.id }, action: 'UPDATE_SCHEDULE', scheduledPublishDate: new Date(opts.publishAt!).toISOString(), fieldsets: ['URL']
        })
        post = s.draftPost
      }
    } else {
      // Brouillon : « UPDATE » ne touche pas à une version déjà en ligne ; la dépublication passe par unpublish().
      const action = opts.status === 'published' ? 'UPDATE_PUBLISH' : opts.status === 'scheduled' ? 'UPDATE_SCHEDULE' : 'UPDATE'
      const d = await this.call<{ draftPost: WixDraftPost }>('PATCH', `/blog/v3/draft-posts/${encodeURIComponent(existing)}`, step, {
        draftPost: { ...draftPost, id: existing }, action, fieldsets: ['URL'],
        ...(opts.status === 'scheduled' ? { scheduledPublishDate: new Date(opts.publishAt!).toISOString() } : {})
      })
      post = d.draftPost
    }
    return this.ref(post)
  }

  async previewUrl(_content: Content): Promise<string | undefined> {
    return undefined
  }

  async remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined> {
    this.ensureArticle(type)
    const d = await this.call<{ draftPost: WixDraftPost }>('GET', `/blog/v3/draft-posts/${encodeURIComponent(id)}`, 'Vérification des modifications')
    return d?.draftPost?.editedDate
  }

  async unpublish(type: ContentType, id: string): Promise<void> {
    this.ensureArticle(type)
    await this.call('PATCH', `/blog/v3/draft-posts/${encodeURIComponent(id)}`, 'Dépublication', { draftPost: { id }, action: 'UPDATE_REVERT_TO_DRAFT' })
  }

  async delete(type: ContentType, id: string): Promise<void> {
    this.ensureArticle(type)
    // Wix demande de repasser un article publié en brouillon avant de le supprimer.
    await this.unpublish(type, id).catch(() => undefined)
    await this.call('DELETE', `/blog/v3/draft-posts/${encodeURIComponent(id)}`, 'Suppression')
  }
}
