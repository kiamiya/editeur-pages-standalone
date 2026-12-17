// Connecteur Webflow (lot 3) : éléments des collections CMS, via la Data API v2 (https://api.webflow.com/v2).
// Authentification : jeton d'API du site (Bearer), droits « cms:read/write », « assets:read/write », « sites:read ».
// Chaque type de contenu (article, page, événement) correspond à une collection CMS ; l'utilisateur indique
// l'identifiant de la collection et le nom (slug) des champs Webflow qui reçoivent chaque information.
// Webflow ne publie pas seul à une date donnée par l'API : la programmation reste locale (planificateur de l'éditeur).
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { Content, ContentStatus, ContentType, RemoteRef, Taxonomy } from '@shared/model'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError, httpJson } from './types'

export const WEBFLOW_API = 'https://api.webflow.com/v2'

export type WebflowField =
  | 'body' | 'excerpt' | 'cover' | 'seoTitle' | 'seoDescription' | 'categories' | 'tags' | 'publishedOn'
  | 'startAt' | 'endAt' | 'location' | 'eventType' | 'registrationUrl' | 'parent'

export interface WebflowCollection {
  /** Identifiant de la collection CMS. */
  id: string
  /** Préfixe d'URL des pages de la collection sur le site (ex. « blog »). */
  urlPrefix?: string
  /** Information de l'éditeur -> slug du champ Webflow. « name » et « slug » sont toujours utilisés. */
  fields?: Partial<Record<WebflowField, string>>
}

export interface WebflowSettings {
  /** Adresse publique du site (pour les liens). */
  baseUrl: string
  siteId: string
  collections: Partial<Record<ContentType, WebflowCollection>>
  /** Collections de référence pour les catégories et les tags (champs « référence multiple »). Vides = texte. */
  categoriesCollectionId?: string
  tagsCollectionId?: string
}

/** Champs du modèle de blog Webflow, utilisés quand l'utilisateur n'a rien précisé. */
export const WEBFLOW_DEFAULT_FIELDS: Partial<Record<WebflowField, string>> = { body: 'post-body', excerpt: 'post-summary', cover: 'main-image' }

interface WebflowItem {
  id: string
  isDraft?: boolean
  isArchived?: boolean
  lastPublished?: string | null
  lastUpdated?: string
  createdOn?: string
  fieldData: Record<string, unknown> & { name?: string; slug?: string }
}

export class WebflowConnector implements Connector {
  constructor(
    private s: WebflowSettings,
    private token: string,
    private ctx: ConnectorContext
  ) {}

  describe(): Capabilities {
    return {
      contentTypes: (Object.keys(this.s.collections ?? {}) as ContentType[]).filter((t) => this.s.collections[t]?.id),
      taxonomies: true,
      remoteDrafts: true,
      scheduling: false,
      outputs: ['html'],
      preview: false,
      pull: true
    }
  }

  private async call<T>(method: string, path: string, step: string, body?: unknown): Promise<T> {
    if (!this.token) throw new ConnectorError('Jeton d’API Webflow manquant : renseignez-le dans les réglages du site.', step)
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${this.token}` }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    try {
      return (await httpJson<T>(this.ctx, WEBFLOW_API + path, { method, step, headers, body: body === undefined ? undefined : JSON.stringify(body) })).data
    } catch (e) {
      if (e instanceof ConnectorError && (e.status === 401 || e.status === 403))
        throw new ConnectorError(`Webflow refuse l’accès (${e.status}) : vérifiez le jeton d’API du site et ses droits (CMS, ressources, site).`, step, e.status)
      if (e instanceof ConnectorError && e.status === 429)
        throw new ConnectorError('Webflow limite le nombre d’appels par minute : réessayez dans une minute.', step, e.status)
      throw e
    }
  }

  private col(type: ContentType): WebflowCollection {
    const c = this.s.collections?.[type]
    if (!c?.id) throw new ConnectorError(`Aucune collection Webflow déclarée pour le type « ${type} » dans les réglages du site.`)
    return c
  }

  private field(c: WebflowCollection, f: WebflowField): string | undefined {
    return c.fields?.[f] ?? (c === this.s.collections.article ? WEBFLOW_DEFAULT_FIELDS[f] : undefined) ?? undefined
  }

  private url(c: WebflowCollection, slug: string | undefined): string | undefined {
    if (!slug || !this.s.baseUrl) return undefined
    const prefix = (c.urlPrefix ?? '').replace(/^\/+|\/+$/g, '')
    return `${this.s.baseUrl.replace(/\/+$/, '')}/${prefix ? prefix + '/' : ''}${slug}`
  }

  private status(it: WebflowItem): ContentStatus {
    if (it.isArchived) return 'archived'
    if (it.isDraft) return 'draft'
    return it.lastPublished ? 'published' : 'draft'
  }

  private ref(c: WebflowCollection, it: WebflowItem): RemoteRef {
    return { id: it.id, url: this.url(c, it.fieldData?.slug), modifiedAt: it.lastUpdated }
  }

  async connect() {
    if (!this.s.siteId) throw new ConnectorError('Identifiant du site Webflow manquant dans les réglages.', 'Connexion')
    const d = await this.call<{ displayName?: string; shortName?: string }>('GET', `/sites/${encodeURIComponent(this.s.siteId)}`, 'Connexion')
    return { account: d?.displayName || d?.shortName || 'site Webflow' }
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    const c = this.col(type)
    const items: RemoteItem[] = []
    for (let offset = 0; offset < 100_000; offset += 100) {
      const d = await this.call<{ items: WebflowItem[]; pagination?: { total?: number } }>('GET', `/collections/${c.id}/items?limit=100&offset=${offset}`, 'Liste des contenus du site')
      for (const it of d.items ?? []) {
        const status = this.status(it)
        if (opts.status && opts.status !== 'any' && opts.status !== status) continue
        const title = String(it.fieldData?.name ?? '')
        if (opts.search && !title.toLowerCase().includes(opts.search.toLowerCase())) continue
        const pub = this.field(c, 'publishedOn')
        items.push({ id: it.id, type, title, status, url: this.url(c, it.fieldData?.slug), modifiedAt: it.lastUpdated, date: (pub && (it.fieldData[pub] as string)) || it.lastPublished || undefined })
      }
      const total = d.pagination?.total ?? 0
      if ((d.items ?? []).length < 100 || offset + 100 >= total) break
    }
    return items
  }

  private async getItem(c: WebflowCollection, id: string, step: string): Promise<WebflowItem> {
    return this.call<WebflowItem>('GET', `/collections/${c.id}/items/${encodeURIComponent(id)}`, step)
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    const c = this.col(type)
    const it = await this.getItem(c, id, 'Récupération')
    const f = (k: WebflowField) => {
      const slug = this.field(c, k)
      return slug ? it.fieldData[slug] : undefined
    }
    const refs = (v: unknown) => (Array.isArray(v) ? v.map(String) : undefined)
    return {
      id: it.id, type, title: String(it.fieldData.name ?? ''), slug: String(it.fieldData.slug ?? ''), html: String(f('body') ?? ''),
      status: this.status(it), excerpt: f('excerpt') as string | undefined, date: (f('publishedOn') as string | undefined) ?? it.lastPublished ?? undefined,
      modifiedAt: it.lastUpdated, url: this.url(c, it.fieldData.slug), categoryRemoteIds: refs(f('categories')), tagRemoteIds: refs(f('tags'))
    }
  }

  /** Ressource du site : métadonnées (avec empreinte MD5) puis envoi du fichier vers le stockage S3 indiqué. */
  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const step = `Envoi du média ${file.fileName}`
    const bytes = await fs.readFile(file.path)
    const fileHash = createHash('md5').update(bytes).digest('hex')
    const meta = await this.call<{ id: string; uploadUrl: string; uploadDetails: Record<string, string>; hostedUrl?: string; assetUrl?: string }>(
      'POST', `/sites/${encodeURIComponent(this.s.siteId)}/assets`, step, { fileName: file.fileName.slice(-100), fileHash, size: bytes.length }
    )
    if (!meta?.uploadUrl) throw new ConnectorError('Webflow n’a pas fourni d’adresse d’envoi.', step)
    const form = new FormData()
    for (const [k, v] of Object.entries(meta.uploadDetails ?? {})) form.append(k, v)
    form.append('file', new Blob([bytes], { type: file.mime }), file.fileName)
    await httpJson(this.ctx, meta.uploadUrl, { method: 'POST', body: form, step })
    return { id: meta.id, url: meta.hostedUrl ?? meta.assetUrl }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    const colId = term.kind === 'category' ? this.s.categoriesCollectionId : this.s.tagsCollectionId
    if (!colId) return { id: term.name } // pas de collection de référence : le libellé est envoyé en texte
    if (term.remote?.id && term.remote.id !== term.name) return term.remote
    const step = `${term.kind === 'category' ? 'Catégorie' : 'Tag'} « ${term.name} »`
    const d = await this.call<{ items: WebflowItem[] }>('GET', `/collections/${colId}/items?slug=${encodeURIComponent(term.slug)}&limit=100`, step)
    const found = (d.items ?? []).find((it) => it.fieldData?.slug === term.slug)
    if (found) return { id: found.id }
    const created = await this.call<WebflowItem>('POST', `/collections/${colId}/items`, step, { isDraft: false, isArchived: false, fieldData: { name: term.name, slug: term.slug } })
    await this.call('POST', `/collections/${colId}/items/publish`, step, { itemIds: [created.id] }).catch(() => undefined)
    return { id: created.id }
  }

  /** Corps de l'élément (exposé pour les tests). */
  buildItem(out: OutgoingContent, opts: PushOptions): Record<string, unknown> {
    const c = out.content
    const col = this.col(c.type)
    const fd: Record<string, unknown> = { name: c.title, slug: c.slug }
    const set = (f: WebflowField, v: unknown) => {
      const slug = this.field(col, f)
      if (slug && v !== undefined && v !== '') fd[slug] = v
    }
    set('body', out.html)
    set('seoTitle', out.seo.title)
    set('seoDescription', out.seo.description)
    if (opts.status === 'published') set('publishedOn', new Date(opts.publishAt ?? Date.now()).toISOString())
    const refs = (ids: string[], colId?: string) => (colId ? ids : ids.join(', '))
    if (c.type === 'article') {
      set('excerpt', c.excerpt)
      if (out.remoteCoverId) set('cover', { fileId: out.remoteCoverId, url: out.remoteCoverUrl, alt: out.seo.title })
      if (out.remoteCategoryIds.length) set('categories', refs(out.remoteCategoryIds, this.s.categoriesCollectionId))
      if (out.remoteTagIds.length) set('tags', refs(out.remoteTagIds, this.s.tagsCollectionId))
    }
    if (c.type === 'event') {
      set('startAt', c.startAt)
      set('endAt', c.endAt)
      set('location', c.location)
      set('eventType', c.eventType)
      set('registrationUrl', c.registrationUrl)
      if (out.remoteCategoryIds.length) set('categories', refs(out.remoteCategoryIds, this.s.categoriesCollectionId))
    }
    if (c.type === 'page' && out.remoteParentId) set('parent', out.remoteParentId)
    return { isDraft: opts.status !== 'published', isArchived: opts.status === 'archived', fieldData: fd }
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const col = this.col(out.content.type)
    const step = 'Envoi du contenu'
    const body = this.buildItem(out, opts)
    const existing = out.content.remote?.id
    let it = existing
      ? await this.call<WebflowItem>('PATCH', `/collections/${col.id}/items/${encodeURIComponent(existing)}`, step, body)
      : await this.call<WebflowItem>('POST', `/collections/${col.id}/items`, step, body)
    if (opts.status === 'published') {
      const p = await this.call<{ publishedItemIds?: string[]; errors?: string[] }>('POST', `/collections/${col.id}/items/publish`, 'Mise en ligne', { itemIds: [it.id] })
      if (p?.errors?.length) throw new ConnectorError(`Webflow n’a pas mis l’élément en ligne : ${p.errors.join(' ; ')}.`, 'Mise en ligne')
      it = await this.getItem(col, it.id, 'Mise en ligne').catch(() => it)
    }
    return this.ref(col, it)
  }

  async previewUrl(_content: Content): Promise<string | undefined> {
    return undefined
  }

  async remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined> {
    return (await this.getItem(this.col(type), id, 'Vérification des modifications')).lastUpdated
  }

  /** Retire l'élément du site publié ; il reste dans le CMS (version de travail). */
  async unpublish(type: ContentType, id: string): Promise<void> {
    const c = this.col(type)
    await this.call('DELETE', `/collections/${c.id}/items/${encodeURIComponent(id)}/live`, 'Dépublication')
  }

  async delete(type: ContentType, id: string): Promise<void> {
    const c = this.col(type)
    await this.unpublish(type, id).catch(() => undefined)
    await this.call('DELETE', `/collections/${c.id}/items/${encodeURIComponent(id)}`, 'Suppression')
  }
}
