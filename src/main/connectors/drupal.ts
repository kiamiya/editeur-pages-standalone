// Connecteur Drupal (lot 2) : JSON:API du cœur (/jsonapi), écriture activée (« Accepter toutes les opérations JSON:API de création, lecture, mise à jour et suppression »).
// Authentification : Basic (module basic_auth du cœur) ou jeton OAuth Bearer (module simple_oauth).
// Les identifiants distants sont les UUID Drupal.
import { promises as fs } from 'node:fs'
import type { Content, ContentStatus, ContentType, RemoteRef, Taxonomy } from '@shared/model'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError, httpJson } from './types'

export interface DrupalSettings {
  /** URL du site, ex. https://www.exemple.fr */
  baseUrl: string
  auth: 'basic' | 'bearer'
  /** Identifiant du compte Drupal (authentification Basic). */
  username?: string
  /** Type de contenu Drupal par type de l'éditeur. */
  bundles?: Partial<Record<ContentType, string>>
  /** Format de texte du corps (doit autoriser le HTML produit, ex. full_html). */
  textFormat?: string
  /** Champ image utilisé pour l'envoi des médias et l'image de une (sur le type des articles). */
  imageField?: string
  /** Vocabulaire et champ de référence des catégories (vide = catégories non envoyées). */
  categoryVocabulary?: string
  categoryField?: string
  /** Vocabulaire et champ de référence des tags. */
  tagVocabulary?: string
  tagField?: string
  /** Champs date et lieu du type « événement ». */
  eventFields?: { start?: string; end?: string; location?: string }
  /** Code langue Drupal (langcode), facultatif. */
  langcode?: string
}

interface JNode {
  type: string
  id: string
  attributes: {
    drupal_internal__nid?: number
    title: string
    status: boolean
    created?: string
    changed?: string
    path?: { alias?: string | null }
    body?: { value: string; summary?: string; format?: string } | null
  }
  relationships?: Record<string, { data: { type: string; id: string } | { type: string; id: string }[] | null }>
}

const DEFAULT_BUNDLES: Record<ContentType, string | undefined> = { article: 'article', page: 'page', event: undefined }
const JSONAPI = 'application/vnd.api+json'

export class DrupalConnector implements Connector {
  private authHeader: string

  constructor(
    private s: DrupalSettings,
    secret: string,
    private ctx: ConnectorContext
  ) {
    if (!secret) throw new ConnectorError(s.auth === 'bearer' ? 'Jeton d’accès Drupal manquant.' : 'Mot de passe Drupal manquant.')
    if (s.auth === 'basic') {
      if (!s.username) throw new ConnectorError('Identifiant Drupal manquant.')
      this.authHeader = 'Basic ' + Buffer.from(`${s.username}:${secret}`).toString('base64')
    } else this.authHeader = 'Bearer ' + secret
  }

  describe(): Capabilities {
    return {
      contentTypes: (['article', 'page', 'event'] as ContentType[]).filter((t) => this.bundleOrUndef(t)),
      taxonomies: !!(this.s.categoryVocabulary || this.s.tagVocabulary),
      remoteDrafts: true,
      // Le cœur de Drupal ne publie pas seul à une date (il faut le module scheduler) : programmation locale.
      scheduling: false,
      outputs: ['html'],
      preview: true,
      pull: true
    }
  }

  private site() {
    return this.s.baseUrl.replace(/\/+$/, '')
  }

  private bundleOrUndef(type: ContentType) {
    return this.s.bundles?.[type] ?? DEFAULT_BUNDLES[type]
  }
  private bundle(type: ContentType) {
    const b = this.bundleOrUndef(type)
    if (!b) throw new ConnectorError('Aucun type de contenu Drupal n’est associé aux événements (réglage « Type Drupal des événements »).')
    return b
  }

  private req<T>(url: string, init: RequestInit & { step?: string } = {}) {
    const headers: Record<string, string> = { Authorization: this.authHeader, Accept: JSONAPI }
    if (typeof init.body === 'string') headers['Content-Type'] = JSONAPI
    return httpJson<T>(this.ctx, url.startsWith('http') ? url : this.site() + '/jsonapi' + url, { ...init, headers: { ...headers, ...((init.headers as Record<string, string>) ?? {}) } })
  }

  private nodeUrl(n: JNode): string | undefined {
    if (n.attributes.path?.alias) return this.site() + n.attributes.path.alias
    return n.attributes.drupal_internal__nid ? `${this.site()}/node/${n.attributes.drupal_internal__nid}` : undefined
  }

  async connect() {
    // Point d'entrée de JSON:API : renvoie le compte courant dans meta.links.me quand on est authentifié.
    const { data } = await this.req<{ meta?: { links?: { me?: { meta?: { id?: string } } } } }>('', { step: 'Connexion' })
    const me = data.meta?.links?.me?.meta?.id
    if (!me) throw new ConnectorError('Drupal répond mais ne reconnaît pas le compte : vérifiez l’authentification (module basic_auth ou simple_oauth).', 'Connexion')
    const { data: u } = await this.req<{ data: { attributes: { display_name?: string; name?: string } } }>(`/user/user/${me}`, { step: 'Connexion' })
    return { account: u.data.attributes.display_name ?? u.data.attributes.name ?? me }
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    const items: RemoteItem[] = []
    const q = new URLSearchParams({ 'page[limit]': '50', [`fields[node--${this.bundle(type)}]`]: 'title,status,changed,created,path,drupal_internal__nid', sort: '-changed' })
    if (opts.status === 'published') q.set('filter[status]', '1')
    else if (opts.status === 'draft') q.set('filter[status]', '0')
    if (opts.search) {
      q.set('filter[t][condition][path]', 'title')
      q.set('filter[t][condition][operator]', 'CONTAINS')
      q.set('filter[t][condition][value]', opts.search)
    }
    let next: string | undefined = `/node/${this.bundle(type)}?${q}`
    for (let i = 0; next && i < 100; i++) {
      const { data }: { data: { data: JNode[]; links?: { next?: { href: string } } } } = await this.req(next, { step: 'Liste des contenus du site' })
      for (const n of data.data) {
        items.push({ id: n.id, type, title: n.attributes.title, status: n.attributes.status ? 'published' : 'draft', url: this.nodeUrl(n), modifiedAt: n.attributes.changed, date: n.attributes.created })
      }
      next = data.links?.next?.href
    }
    return items
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    const { data } = await this.req<{ data: JNode }>(`/node/${this.bundle(type)}/${id}`, { step: 'Récupération' })
    const n = data.data
    const ids = (field?: string) => {
      const rel = field ? n.relationships?.[field]?.data : undefined
      return rel ? (Array.isArray(rel) ? rel : [rel]).map((r) => r.id) : undefined
    }
    return {
      id: n.id, type, title: n.attributes.title, slug: (n.attributes.path?.alias ?? '').split('/').filter(Boolean).pop() ?? '',
      html: n.attributes.body?.value ?? '', status: n.attributes.status ? 'published' : 'draft', excerpt: n.attributes.body?.summary || undefined,
      date: n.attributes.created, modifiedAt: n.attributes.changed, url: this.nodeUrl(n),
      categoryRemoteIds: ids(this.s.categoryField), tagRemoteIds: ids(this.s.tagField)
    }
  }

  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    // Envoi « binaire » de JSON:API : le fichier est rangé selon les réglages du champ image (dossier, extensions, poids).
    const field = this.s.imageField || 'field_image'
    const safeName = file.fileName.replace(/[^\w.-]+/g, '-')
    const { data } = await this.req<{ data: { id: string; attributes: { uri: { url: string }; changed?: string } } }>(`/node/${this.bundle('article')}/${field}`, {
      method: 'POST',
      step: `Envoi du média ${file.fileName}`,
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `file; filename="${safeName}"` },
      body: await fs.readFile(file.path)
    })
    const url = data.data.attributes.uri.url
    return { id: data.data.id, url: url.startsWith('http') ? url : this.site() + url, modifiedAt: data.data.attributes.changed, hash: file.sha256 }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    if (term.remote?.id) return term.remote
    const vocab = term.kind === 'category' ? this.s.categoryVocabulary : this.s.tagVocabulary
    if (!vocab) return { id: term.slug }
    const step = `${term.kind === 'category' ? 'Catégorie' : 'Tag'} « ${term.name} »`
    const q = new URLSearchParams({ 'filter[name]': term.name })
    const { data: found } = await this.req<{ data: { id: string }[] }>(`/taxonomy_term/${vocab}?${q}`, { step })
    if (found.data.length) return { id: found.data[0].id }
    const attributes: Record<string, unknown> = { name: term.name }
    if (term.description) attributes.description = { value: term.description, format: 'plain_text' }
    const { data } = await this.req<{ data: { id: string } }>(`/taxonomy_term/${vocab}`, {
      method: 'POST', step, body: JSON.stringify({ data: { type: `taxonomy_term--${vocab}`, attributes } })
    })
    return { id: data.data.id }
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const c = out.content
    const bundle = this.bundle(c.type)
    const attributes: Record<string, unknown> = {
      title: c.title,
      // Brouillon, programmé (publié par l'éditeur à l'heure dite) et archivé restent non publiés côté Drupal.
      status: opts.status === 'published',
      body: { value: out.html, format: this.s.textFormat || 'full_html', ...(c.type === 'article' ? { summary: c.excerpt } : {}) },
      path: { alias: '/' + c.slug.replace(/^\/+/, ''), pathauto: false }
    }
    if (this.s.langcode) attributes.langcode = this.s.langcode
    const relationships: Record<string, unknown> = {}
    if (c.type === 'article') {
      if (this.s.categoryField && this.s.categoryVocabulary)
        relationships[this.s.categoryField] = { data: out.remoteCategoryIds.map((id) => ({ type: `taxonomy_term--${this.s.categoryVocabulary}`, id })) }
      if (this.s.tagField && this.s.tagVocabulary)
        relationships[this.s.tagField] = { data: out.remoteTagIds.map((id) => ({ type: `taxonomy_term--${this.s.tagVocabulary}`, id })) }
      if (out.remoteCoverId) relationships[this.s.imageField || 'field_image'] = { data: { type: 'file--file', id: out.remoteCoverId, meta: { alt: c.title } } }
    }
    if (c.type === 'event') {
      const f = this.s.eventFields ?? {}
      if (f.start) attributes[f.start] = c.startAt
      if (f.end) attributes[f.end] = c.endAt
      if (f.location && c.location) attributes[f.location] = c.location
    }
    const data: Record<string, unknown> = { type: `node--${bundle}`, attributes }
    if (Object.keys(relationships).length) data.relationships = relationships
    if (c.remote?.id) data.id = c.remote.id
    const { data: res } = await this.req<{ data: JNode }>(`/node/${bundle}${c.remote?.id ? '/' + c.remote.id : ''}`, {
      method: c.remote?.id ? 'PATCH' : 'POST', step: 'Envoi du contenu', body: JSON.stringify({ data })
    })
    const n = res.data
    return { id: n.id, url: this.nodeUrl(n), modifiedAt: n.attributes.changed, publishedAt: n.attributes.created }
  }

  async previewUrl(content: Content): Promise<string | undefined> {
    if (!content.remote?.id) return undefined
    const { data } = await this.req<{ data: JNode }>(`/node/${this.bundle(content.type)}/${content.remote.id}`)
    // Un nœud non publié ne s'affiche qu'à une personne connectée au site.
    return this.nodeUrl(data.data)
  }

  async remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined> {
    const b = this.bundle(type)
    const { data } = await this.req<{ data: JNode }>(`/node/${b}/${id}?fields[node--${b}]=changed`, { step: 'Vérification des modifications' })
    return data.data.attributes.changed
  }

  async unpublish(type: ContentType, id: string): Promise<void> {
    const b = this.bundle(type)
    await this.req(`/node/${b}/${id}`, { method: 'PATCH', step: 'Dépublication', body: JSON.stringify({ data: { type: `node--${b}`, id, attributes: { status: false } } }) })
  }

  async delete(type: ContentType, id: string): Promise<void> {
    // Drupal n'a pas de corbeille dans le cœur : suppression définitive côté site.
    await this.req(`/node/${this.bundle(type)}/${id}`, { method: 'DELETE', step: 'Suppression' })
  }
}
