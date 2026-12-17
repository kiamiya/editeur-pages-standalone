// Connecteur CMS headless (lot 2) : Strapi 5, Directus 10+ et Contentful (API de gestion).
// Le modèle de contenu d'un CMS headless est libre : l'utilisateur indique la collection (ou le type de contenu)
// par type de l'éditeur et le nom des champs. Les valeurs par défaut suivent les conventions les plus courantes.
// Le site reçoit soit le HTML calculé, soit les blocs JSON (format « blocs ») qu'il affiche avec ses propres gabarits.
import { promises as fs } from 'node:fs'
import type { Content, ContentStatus, ContentType, RemoteRef, Taxonomy } from '@shared/model'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError, httpJson } from './types'

export type HeadlessPlatform = 'strapi' | 'directus' | 'contentful'

export type HeadlessField =
  | 'title' | 'slug' | 'html' | 'blocks' | 'excerpt' | 'cover' | 'seoTitle' | 'seoDescription'
  | 'categories' | 'tags' | 'startAt' | 'endAt' | 'location' | 'status' | 'updatedAt'

export interface HeadlessSettings {
  /** Strapi et Directus : URL de l'API. Contentful : adresse publique du site (sert à l'aperçu). */
  baseUrl: string
  platform: HeadlessPlatform
  /** Collection (Strapi : nom pluriel de l'API, ex. « articles » ; Directus : collection ; Contentful : identifiant du type de contenu). */
  collections?: Partial<Record<ContentType, string>>
  /** Nom des champs côté CMS. Chaîne vide = champ non envoyé. */
  fields?: Partial<Record<HeadlessField, string>>
  /** Collections des catégories et des tags (champs « name » et « slug »). Vide = taxonomies non envoyées. */
  categoryCollection?: string
  tagCollection?: string
  /** Directus : clé de la table de jonction pour les relations plusieurs-à-plusieurs (ex. « tags_id »). */
  junctionKeys?: { categories?: string; tags?: string }
  /** Contentful : espace, environnement et langue des champs. */
  spaceId?: string
  environment?: string
  locale?: string
  /** Adresse d'aperçu, ex. « https://site.fr/api/preview?type={type}&slug={slug}&id={id} ». */
  previewUrlTemplate?: string
}

const DEFAULT_FIELDS: Record<HeadlessPlatform, Record<HeadlessField, string>> = {
  strapi: {
    title: 'title', slug: 'slug', html: 'content', blocks: 'blocks', excerpt: 'excerpt', cover: 'cover', seoTitle: '', seoDescription: '',
    categories: 'categories', tags: 'tags', startAt: 'startAt', endAt: 'endAt', location: 'location', status: '', updatedAt: 'updatedAt'
  },
  directus: {
    title: 'title', slug: 'slug', html: 'content', blocks: 'blocks', excerpt: 'excerpt', cover: 'cover', seoTitle: '', seoDescription: '',
    categories: 'categories', tags: 'tags', startAt: 'start_at', endAt: 'end_at', location: 'location', status: 'status', updatedAt: 'date_updated'
  },
  contentful: {
    title: 'title', slug: 'slug', html: 'body', blocks: 'blocks', excerpt: 'excerpt', cover: 'cover', seoTitle: '', seoDescription: '',
    categories: 'categories', tags: 'tags', startAt: 'startAt', endAt: 'endAt', location: 'location', status: '', updatedAt: ''
  }
}

const DEFAULT_COLLECTIONS: Record<HeadlessPlatform, Partial<Record<ContentType, string>>> = {
  strapi: { article: 'articles', page: 'pages' },
  directus: { article: 'articles', page: 'pages' },
  contentful: { article: 'article', page: 'page' }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Partie commune : correspondance des champs, collections, aperçu. Chaque plateforme fournit le transport. */
abstract class HeadlessBase implements Connector {
  protected f: Record<HeadlessField, string>

  constructor(
    protected s: HeadlessSettings,
    protected secret: string,
    protected ctx: ConnectorContext
  ) {
    if (!secret) throw new ConnectorError('Jeton d’API du CMS manquant.')
    this.f = { ...DEFAULT_FIELDS[s.platform], ...(s.fields ?? {}) }
  }

  abstract describe(): Capabilities
  abstract connect(): Promise<{ account: string }>
  abstract listRemote(type: ContentType, opts?: { status?: ContentStatus | 'any'; search?: string }): Promise<RemoteItem[]>
  abstract pull(type: ContentType, id: string): Promise<PulledContent>
  abstract uploadMedia(file: MediaUpload): Promise<RemoteRef>
  abstract upsertTaxonomy(term: Taxonomy): Promise<RemoteRef>
  abstract push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef>
  abstract remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined>
  abstract unpublish(type: ContentType, id: string): Promise<void>
  abstract delete(type: ContentType, id: string): Promise<void>

  protected types(): ContentType[] {
    return (['article', 'page', 'event'] as ContentType[]).filter((t) => this.s.collections?.[t] ?? DEFAULT_COLLECTIONS[this.s.platform][t])
  }

  protected collection(type: ContentType): string {
    const c = this.s.collections?.[type] ?? DEFAULT_COLLECTIONS[this.s.platform][type]
    if (!c) throw new ConnectorError(`Aucune collection du CMS n’est associée au type « ${type} » : complétez les réglages.`)
    return c
  }

  protected api() {
    return this.s.baseUrl.replace(/\/+$/, '')
  }

  /** Valeurs « à plat » du contenu, avec les noms de champs du CMS. Les relations sont ajoutées par chaque plateforme. */
  protected plainFields(out: OutgoingContent): Record<string, unknown> {
    const c = out.content
    const v: Record<string, unknown> = {}
    const put = (k: HeadlessField, val: unknown) => {
      if (this.f[k] && val !== undefined) v[this.f[k]] = val
    }
    put('title', c.title)
    put('slug', c.slug)
    if (out.output === 'blocks') put('blocks', out.blocksJson)
    else put('html', out.html)
    if (c.type === 'article') put('excerpt', c.excerpt)
    put('seoTitle', out.seo.title)
    put('seoDescription', out.seo.description)
    if (c.type === 'event') {
      put('startAt', c.startAt)
      put('endAt', c.endAt)
      put('location', c.location)
    }
    return v
  }

  protected readField(item: Record<string, unknown>, k: HeadlessField): unknown {
    return this.f[k] ? item[this.f[k]] : undefined
  }

  async previewUrl(content: Content): Promise<string | undefined> {
    if (!this.s.previewUrlTemplate || !content.remote?.id) return undefined
    return this.s.previewUrlTemplate
      .replace(/\{id\}/g, encodeURIComponent(content.remote.id))
      .replace(/\{slug\}/g, encodeURIComponent(content.slug))
      .replace(/\{type\}/g, content.type)
  }
}

// ---------- Strapi 5 ----------

interface StrapiDoc {
  id: number
  documentId: string
  publishedAt?: string | null
  updatedAt?: string
  createdAt?: string
  [k: string]: unknown
}

export class StrapiConnector extends HeadlessBase {
  describe(): Capabilities {
    return { contentTypes: this.types(), taxonomies: !!(this.s.categoryCollection || this.s.tagCollection), remoteDrafts: true, scheduling: false, outputs: ['html', 'blocks'], preview: !!this.s.previewUrlTemplate, pull: true }
  }

  private req<T>(path: string, init: RequestInit & { step?: string } = {}) {
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.secret, Accept: 'application/json' }
    if (typeof init.body === 'string') headers['Content-Type'] = 'application/json'
    return httpJson<T>(this.ctx, `${this.api()}/api${path}`, { ...init, headers })
  }

  private item(d: StrapiDoc, type: ContentType, published: boolean): RemoteItem {
    return { id: d.documentId, type, title: String(this.readField(d, 'title') ?? ''), status: published ? 'published' : 'draft', modifiedAt: d.updatedAt, date: d.publishedAt ?? d.createdAt }
  }

  async connect() {
    await this.req(`/${this.collection(this.types()[0] ?? 'article')}?pagination[pageSize]=1`, { step: 'Connexion' })
    return { account: 'Strapi · jeton d’API' }
  }

  private async listAll(col: string, status: 'draft' | 'published', search?: string): Promise<StrapiDoc[]> {
    const all: StrapiDoc[] = []
    for (let page = 1; page <= 50; page++) {
      const q = new URLSearchParams({ status, 'pagination[page]': String(page), 'pagination[pageSize]': '100', sort: 'updatedAt:desc' })
      if (search && this.f.title) q.set(`filters[${this.f.title}][$containsi]`, search)
      const { data } = await this.req<{ data: StrapiDoc[]; meta?: { pagination?: { pageCount?: number } } }>(`/${col}?${q}`, { step: 'Liste des contenus du site' })
      all.push(...data.data)
      if (page >= (data.meta?.pagination?.pageCount ?? 1)) break
    }
    return all
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    // Strapi 5 garde une version brouillon de chaque document ; la version publiée existe en plus quand il est en ligne.
    const col = this.collection(type)
    const published = await this.listAll(col, 'published', opts.search)
    if (opts.status === 'published') return published.map((d) => this.item(d, type, true))
    const live = new Set(published.map((d) => d.documentId))
    const items = (await this.listAll(col, 'draft', opts.search)).map((d) => this.item(d, type, live.has(d.documentId)))
    return opts.status === 'draft' ? items.filter((i) => i.status === 'draft') : items
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    const { data } = await this.req<{ data: StrapiDoc }>(`/${this.collection(type)}/${id}?status=draft&populate=*`, { step: 'Récupération' })
    const d = data.data
    const rel = (k: HeadlessField) => {
      const v = this.readField(d, k)
      return Array.isArray(v) ? v.map((x) => String((x as StrapiDoc).documentId ?? x)) : undefined
    }
    return {
      id: d.documentId, type, title: String(this.readField(d, 'title') ?? ''), slug: String(this.readField(d, 'slug') ?? ''),
      html: String(this.readField(d, 'html') ?? ''), status: d.publishedAt ? 'published' : 'draft', excerpt: (this.readField(d, 'excerpt') as string) || undefined,
      date: d.createdAt, modifiedAt: d.updatedAt, categoryRemoteIds: rel('categories'), tagRemoteIds: rel('tags')
    }
  }

  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const form = new FormData()
    form.append('files', new Blob([await fs.readFile(file.path)], { type: file.mime }), file.fileName)
    form.append('fileInfo', JSON.stringify({ name: file.fileName, alternativeText: file.alt, caption: file.caption ?? '' }))
    const { data } = await this.req<{ id: number; url: string; updatedAt?: string }[]>('/upload', { method: 'POST', body: form, step: `Envoi du média ${file.fileName}` })
    const f = data[0]
    if (!f) throw new ConnectorError('Strapi n’a renvoyé aucun fichier.', `Envoi du média ${file.fileName}`)
    return { id: String(f.id), url: f.url.startsWith('http') ? f.url : this.api() + f.url, modifiedAt: f.updatedAt, hash: file.sha256 }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    if (term.remote?.id) return term.remote
    const col = term.kind === 'category' ? this.s.categoryCollection : this.s.tagCollection
    if (!col) return { id: term.slug }
    const step = `${term.kind === 'category' ? 'Catégorie' : 'Tag'} « ${term.name} »`
    const { data: found } = await this.req<{ data: StrapiDoc[] }>(`/${col}?filters[slug][$eq]=${encodeURIComponent(term.slug)}&status=draft`, { step })
    if (found.data.length) return { id: found.data[0].documentId }
    const body = { data: { name: term.name, slug: term.slug, ...(term.description ? { description: term.description } : {}) } }
    const { data } = await this.req<{ data: StrapiDoc }>(`/${col}?status=published`, { method: 'POST', step, body: JSON.stringify(body) })
    return { id: data.data.documentId }
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const c = out.content
    const fields = this.plainFields(out)
    if (c.type === 'article') {
      if (this.f.cover && out.remoteCoverId) fields[this.f.cover] = Number(out.remoteCoverId)
      if (this.f.categories && this.s.categoryCollection) fields[this.f.categories] = out.remoteCategoryIds
      if (this.f.tags && this.s.tagCollection) fields[this.f.tags] = out.remoteTagIds
    }
    // [Hypothèse] Paramètre « status » de l'API REST de Strapi 5 : « published » publie, « draft » n'écrit que le brouillon.
    const status = opts.status === 'published' ? 'published' : 'draft'
    const col = this.collection(c.type)
    const { data } = await this.req<{ data: StrapiDoc }>(c.remote?.id ? `/${col}/${c.remote.id}?status=${status}` : `/${col}?status=${status}`, {
      method: c.remote?.id ? 'PUT' : 'POST', step: 'Envoi du contenu', body: JSON.stringify({ data: fields })
    })
    return { id: data.data.documentId, modifiedAt: data.data.updatedAt, publishedAt: data.data.publishedAt ?? undefined }
  }

  async remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined> {
    const { data } = await this.req<{ data: StrapiDoc }>(`/${this.collection(type)}/${id}?status=draft&fields[0]=updatedAt`, { step: 'Vérification des modifications' })
    return data.data.updatedAt
  }

  async unpublish(): Promise<void> {
    throw new ConnectorError('L’API REST de Strapi ne permet pas de dépublier : dépubliez le contenu depuis l’administration Strapi.', 'Dépublication')
  }

  async delete(type: ContentType, id: string): Promise<void> {
    await this.req(`/${this.collection(type)}/${id}`, { method: 'DELETE', step: 'Suppression' })
  }
}

// ---------- Directus ----------

export class DirectusConnector extends HeadlessBase {
  describe(): Capabilities {
    return { contentTypes: this.types(), taxonomies: !!(this.s.categoryCollection || this.s.tagCollection), remoteDrafts: !!this.f.status, scheduling: false, outputs: ['html', 'blocks'], preview: !!this.s.previewUrlTemplate, pull: true }
  }

  private req<T>(path: string, init: RequestInit & { step?: string } = {}) {
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.secret, Accept: 'application/json' }
    if (typeof init.body === 'string') headers['Content-Type'] = 'application/json'
    return httpJson<T>(this.ctx, this.api() + path, { ...init, headers })
  }

  private statusOf(v: unknown): ContentStatus {
    return v === 'published' ? 'published' : v === 'archived' ? 'archived' : 'draft'
  }

  async connect() {
    const { data } = await this.req<{ data: { first_name?: string; last_name?: string; email?: string } }>('/users/me', { step: 'Connexion' })
    const u = data.data
    return { account: [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email || 'Directus' }
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    const items: RemoteItem[] = []
    for (let page = 1; page <= 50; page++) {
      const q = new URLSearchParams({ limit: '100', page: String(page) })
      if (opts.status && opts.status !== 'any' && this.f.status) q.set(`filter[${this.f.status}][_eq]`, opts.status === 'scheduled' ? 'draft' : opts.status)
      if (opts.search) q.set('search', opts.search)
      const { data } = await this.req<{ data: Record<string, unknown>[] }>(`/items/${this.collection(type)}?${q}`, { step: 'Liste des contenus du site' })
      for (const d of data.data)
        items.push({ id: String(d.id), type, title: String(this.readField(d, 'title') ?? ''), status: this.f.status ? this.statusOf(this.readField(d, 'status')) : 'published', modifiedAt: this.readField(d, 'updatedAt') as string | undefined })
      if (data.data.length < 100) break
    }
    return items
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    const { data } = await this.req<{ data: Record<string, unknown> }>(`/items/${this.collection(type)}/${id}`, { step: 'Récupération' })
    const d = data.data
    return {
      id: String(d.id), type, title: String(this.readField(d, 'title') ?? ''), slug: String(this.readField(d, 'slug') ?? ''), html: String(this.readField(d, 'html') ?? ''),
      status: this.f.status ? this.statusOf(this.readField(d, 'status')) : 'published', excerpt: (this.readField(d, 'excerpt') as string) || undefined,
      modifiedAt: this.readField(d, 'updatedAt') as string | undefined
    }
  }

  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const form = new FormData()
    form.append('title', file.alt || file.fileName)
    if (file.caption) form.append('description', file.caption)
    // Directus exige le fichier en dernier dans le formulaire.
    form.append('file', new Blob([await fs.readFile(file.path)], { type: file.mime }), file.fileName)
    const { data } = await this.req<{ data: { id: string; modified_on?: string } }>('/files', { method: 'POST', body: form, step: `Envoi du média ${file.fileName}` })
    return { id: data.data.id, url: `${this.api()}/assets/${data.data.id}`, modifiedAt: data.data.modified_on ?? undefined, hash: file.sha256 }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    if (term.remote?.id) return term.remote
    const col = term.kind === 'category' ? this.s.categoryCollection : this.s.tagCollection
    if (!col) return { id: term.slug }
    const step = `${term.kind === 'category' ? 'Catégorie' : 'Tag'} « ${term.name} »`
    const { data: found } = await this.req<{ data: { id: string | number }[] }>(`/items/${col}?filter[slug][_eq]=${encodeURIComponent(term.slug)}&limit=1`, { step })
    if (found.data.length) return { id: String(found.data[0].id) }
    const { data } = await this.req<{ data: { id: string | number } }>(`/items/${col}`, { method: 'POST', step, body: JSON.stringify({ name: term.name, slug: term.slug }) })
    return { id: String(data.data.id) }
  }

  private relation(ids: string[], junctionKey?: string): unknown[] {
    return junctionKey ? ids.map((id) => ({ [junctionKey]: id })) : ids
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const c = out.content
    const fields = this.plainFields(out)
    if (this.f.status) fields[this.f.status] = opts.status === 'published' ? 'published' : opts.status === 'archived' ? 'archived' : 'draft'
    if (c.type === 'article') {
      if (this.f.cover && out.remoteCoverId) fields[this.f.cover] = out.remoteCoverId
      if (this.f.categories && this.s.categoryCollection) fields[this.f.categories] = this.relation(out.remoteCategoryIds, this.s.junctionKeys?.categories)
      if (this.f.tags && this.s.tagCollection) fields[this.f.tags] = this.relation(out.remoteTagIds, this.s.junctionKeys?.tags)
    }
    const col = this.collection(c.type)
    const { data } = await this.req<{ data: Record<string, unknown> }>(c.remote?.id ? `/items/${col}/${c.remote.id}` : `/items/${col}`, {
      method: c.remote?.id ? 'PATCH' : 'POST', step: 'Envoi du contenu', body: JSON.stringify(fields)
    })
    return { id: String(data.data.id), modifiedAt: this.readField(data.data, 'updatedAt') as string | undefined }
  }

  async remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined> {
    if (!this.f.updatedAt) return undefined
    const { data } = await this.req<{ data: Record<string, unknown> }>(`/items/${this.collection(type)}/${id}?fields=${this.f.updatedAt}`, { step: 'Vérification des modifications' })
    return this.readField(data.data, 'updatedAt') as string | undefined
  }

  async unpublish(type: ContentType, id: string): Promise<void> {
    if (!this.f.status) throw new ConnectorError('Cette collection n’a pas de champ de statut : impossible de dépublier.', 'Dépublication')
    await this.req(`/items/${this.collection(type)}/${id}`, { method: 'PATCH', step: 'Dépublication', body: JSON.stringify({ [this.f.status]: 'draft' }) })
  }

  async delete(type: ContentType, id: string): Promise<void> {
    await this.req(`/items/${this.collection(type)}/${id}`, { method: 'DELETE', step: 'Suppression' })
  }
}

// ---------- Contentful (API de gestion) ----------

interface CfSys {
  id: string
  version: number
  publishedVersion?: number
  archivedVersion?: number
  updatedAt?: string
  createdAt?: string
  publishedAt?: string
}
interface CfEntity {
  sys: CfSys
  fields: Record<string, Record<string, unknown>>
}

const CMA = 'https://api.contentful.com'
const CF_UPLOAD = 'https://upload.contentful.com'

export class ContentfulConnector extends HeadlessBase {
  /** Délai entre deux vérifications du traitement d'une image (modifiable pour les tests). */
  pollDelayMs = 700

  constructor(s: HeadlessSettings, secret: string, ctx: ConnectorContext) {
    super(s, secret, ctx)
    if (!s.spaceId) throw new ConnectorError('Identifiant de l’espace Contentful manquant.')
  }

  describe(): Capabilities {
    return { contentTypes: this.types(), taxonomies: !!(this.s.categoryCollection || this.s.tagCollection), remoteDrafts: true, scheduling: false, outputs: ['html', 'blocks'], preview: !!this.s.previewUrlTemplate, pull: true }
  }

  private loc() {
    return this.s.locale || 'fr'
  }
  private env() {
    return `/spaces/${this.s.spaceId}/environments/${this.s.environment || 'master'}`
  }

  private req<T>(path: string, init: RequestInit & { step?: string; version?: number; contentType?: string } = {}) {
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.secret, Accept: 'application/json' }
    if (typeof init.body === 'string') headers['Content-Type'] = 'application/vnd.contentful.management.v1+json'
    if (init.version !== undefined) headers['X-Contentful-Version'] = String(init.version)
    if (init.contentType) headers['X-Contentful-Content-Type'] = init.contentType
    const url = path.startsWith('http') ? path : CMA + this.env() + path
    return httpJson<T>(this.ctx, url, { method: init.method, body: init.body, step: init.step, headers: { ...headers, ...((init.headers as Record<string, string>) ?? {}) } })
  }

  private localize(v: Record<string, unknown>): Record<string, Record<string, unknown>> {
    return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, { [this.loc()]: val }]))
  }
  private val(e: CfEntity, k: HeadlessField): unknown {
    return this.f[k] ? e.fields[this.f[k]]?.[this.loc()] : undefined
  }
  private statusOf(sys: CfSys): ContentStatus {
    if (sys.archivedVersion) return 'archived'
    return sys.publishedVersion ? 'published' : 'draft'
  }
  private link(linkType: 'Entry' | 'Asset', id: string) {
    return { sys: { type: 'Link', linkType, id } }
  }

  async connect() {
    const { data } = await this.req<{ firstName?: string; lastName?: string; email?: string }>(`${CMA}/users/me`, { step: 'Connexion' })
    await this.req(`/content_types?limit=1`, { step: 'Connexion' })
    return { account: [data.firstName, data.lastName].filter(Boolean).join(' ') || data.email || 'Contentful' }
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    const items: RemoteItem[] = []
    for (let skip = 0; skip < 5000; skip += 100) {
      const q = new URLSearchParams({ content_type: this.collection(type), limit: '100', skip: String(skip), order: '-sys.updatedAt' })
      if (opts.search) q.set('query', opts.search)
      const { data } = await this.req<{ items: CfEntity[]; total: number }>(`/entries?${q}`, { step: 'Liste des contenus du site' })
      for (const e of data.items) items.push({ id: e.sys.id, type, title: String(this.val(e, 'title') ?? ''), status: this.statusOf(e.sys), modifiedAt: e.sys.updatedAt, date: e.sys.publishedAt ?? e.sys.createdAt })
      if (skip + 100 >= data.total) break
    }
    return opts.status && opts.status !== 'any' ? items.filter((i) => i.status === opts.status) : items
  }

  private async entry(id: string, step?: string) {
    return (await this.req<CfEntity>(`/entries/${id}`, { step })).data
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    const e = await this.entry(id, 'Récupération')
    const links = (k: HeadlessField) => {
      const v = this.val(e, k)
      return Array.isArray(v) ? v.map((l) => (l as { sys: { id: string } }).sys.id) : undefined
    }
    return {
      id: e.sys.id, type, title: String(this.val(e, 'title') ?? ''), slug: String(this.val(e, 'slug') ?? ''), html: String(this.val(e, 'html') ?? ''),
      status: this.statusOf(e.sys), excerpt: (this.val(e, 'excerpt') as string) || undefined, date: e.sys.createdAt, modifiedAt: e.sys.updatedAt,
      categoryRemoteIds: links('categories'), tagRemoteIds: links('tags')
    }
  }

  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const step = `Envoi du média ${file.fileName}`
    const { data: up } = await this.req<{ sys: { id: string } }>(`${CF_UPLOAD}/spaces/${this.s.spaceId}/uploads`, {
      method: 'POST', step, body: await fs.readFile(file.path), headers: { 'Content-Type': 'application/octet-stream' }
    })
    const loc = this.loc()
    const { data: asset } = await this.req<CfEntity>('/assets', {
      method: 'POST', step,
      body: JSON.stringify({
        fields: {
          title: { [loc]: file.alt || file.fileName },
          description: { [loc]: file.caption ?? file.alt },
          file: { [loc]: { contentType: file.mime, fileName: file.fileName, uploadFrom: { sys: { type: 'Link', linkType: 'Upload', id: up.sys.id } } } }
        }
      })
    })
    await this.req(`/assets/${asset.sys.id}/files/${loc}/process`, { method: 'PUT', step, version: asset.sys.version })
    // Le traitement est asynchrone : on attend que Contentful fournisse l'URL du fichier.
    for (let i = 0; i < 20; i++) {
      const { data: a } = await this.req<CfEntity>(`/assets/${asset.sys.id}`, { step })
      const url = (a.fields.file?.[loc] as { url?: string } | undefined)?.url
      if (url) {
        const { data: pub } = await this.req<CfEntity>(`/assets/${a.sys.id}/published`, { method: 'PUT', step, version: a.sys.version })
        return { id: a.sys.id, url: url.startsWith('//') ? 'https:' + url : url, modifiedAt: pub.sys.updatedAt, hash: file.sha256 }
      }
      await sleep(this.pollDelayMs)
    }
    throw new ConnectorError('Contentful n’a pas fini de traiter l’image à temps : réessayez la publication.', step)
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    if (term.remote?.id) return term.remote
    const ct = term.kind === 'category' ? this.s.categoryCollection : this.s.tagCollection
    if (!ct) return { id: term.slug }
    const step = `${term.kind === 'category' ? 'Catégorie' : 'Tag'} « ${term.name} »`
    const { data: found } = await this.req<{ items: CfEntity[] }>(`/entries?content_type=${encodeURIComponent(ct)}&fields.slug=${encodeURIComponent(term.slug)}&limit=1`, { step })
    if (found.items.length) return { id: found.items[0].sys.id }
    const { data: e } = await this.req<CfEntity>('/entries', { method: 'POST', step, contentType: ct, body: JSON.stringify({ fields: this.localize({ name: term.name, slug: term.slug }) }) })
    await this.req(`/entries/${e.sys.id}/published`, { method: 'PUT', step, version: e.sys.version })
    return { id: e.sys.id }
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const c = out.content
    const step = 'Envoi du contenu'
    const plain = this.plainFields(out)
    if (c.type === 'article') {
      if (this.f.cover && out.remoteCoverId) plain[this.f.cover] = this.link('Asset', out.remoteCoverId)
      if (this.f.categories && this.s.categoryCollection) plain[this.f.categories] = out.remoteCategoryIds.map((id) => this.link('Entry', id))
      if (this.f.tags && this.s.tagCollection) plain[this.f.tags] = out.remoteTagIds.map((id) => this.link('Entry', id))
    }
    let saved: CfEntity
    if (c.remote?.id) {
      // Contentful remplace l'entrée entière : on garde les champs que l'éditeur ne gère pas.
      const current = await this.entry(c.remote.id, step)
      const fields = { ...current.fields, ...this.localize(plain) }
      saved = (await this.req<CfEntity>(`/entries/${c.remote.id}`, { method: 'PUT', step, version: current.sys.version, body: JSON.stringify({ fields }) })).data
    } else {
      saved = (await this.req<CfEntity>('/entries', { method: 'POST', step, contentType: this.collection(c.type), body: JSON.stringify({ fields: this.localize(plain) }) })).data
    }
    if (opts.status === 'published') {
      saved = (await this.req<CfEntity>(`/entries/${saved.sys.id}/published`, { method: 'PUT', step: 'Publication', version: saved.sys.version })).data
    } else if (saved.sys.publishedVersion) {
      saved = (await this.req<CfEntity>(`/entries/${saved.sys.id}/published`, { method: 'DELETE', step: 'Dépublication' })).data
    }
    return { id: saved.sys.id, modifiedAt: saved.sys.updatedAt, publishedAt: saved.sys.publishedAt }
  }

  async remoteModifiedAt(_type: ContentType, id: string): Promise<string | undefined> {
    return (await this.entry(id, 'Vérification des modifications')).sys.updatedAt
  }

  async unpublish(_type: ContentType, id: string): Promise<void> {
    await this.req(`/entries/${id}/published`, { method: 'DELETE', step: 'Dépublication' })
  }

  async delete(_type: ContentType, id: string): Promise<void> {
    const e = await this.entry(id, 'Suppression')
    if (e.sys.publishedVersion) await this.unpublish('article', id)
    await this.req(`/entries/${id}`, { method: 'DELETE', step: 'Suppression' })
  }
}

export function createHeadlessConnector(s: HeadlessSettings, secret: string, ctx: ConnectorContext): Connector {
  switch (s.platform) {
    case 'strapi':
      return new StrapiConnector(s, secret, ctx)
    case 'directus':
      return new DirectusConnector(s, secret, ctx)
    case 'contentful':
      return new ContentfulConnector(s, secret, ctx)
    default:
      throw new ConnectorError('Choisissez la plateforme du CMS headless : Strapi, Directus ou Contentful.')
  }
}
