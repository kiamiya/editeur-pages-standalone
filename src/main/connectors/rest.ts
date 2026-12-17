// Connecteur REST générique (lot 1) : publie vers un site sur mesure sans écrire de code.
// L'utilisateur déclare l'URL de l'API, l'authentification, les chemins par opération et la correspondance des champs.
import { promises as fs } from 'node:fs'
import type { Content, ContentStatus, ContentType, RemoteRef, Taxonomy } from '@shared/model'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, MenuItemOut, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError, httpJson } from './types'

export type AuthType = 'none' | 'bearer' | 'header' | 'basic'

/** « MÉTHODE /chemin/{id} », ex. « PUT /api/articles/{id} ». */
export type Route = string

export interface RestTypeRoutes {
  list?: Route
  get?: Route
  create: Route
  update?: Route
  delete?: Route
}

export interface RestSettings {
  baseUrl: string
  auth: { type: AuthType; headerName?: string; username?: string }
  routes: Partial<Record<ContentType, RestTypeRoutes>>
  /** Envoi des médias en multipart/form-data, champ « file ». */
  mediaRoute?: Route
  taxonomyRoutes?: { category?: Route; tag?: Route }
  /** Menu de navigation (B05) : reçoit { items: [{ id, label, url, children }] }, ex. « PUT /api/menu ». */
  menuRoute?: Route
  /** Champ de l'éditeur -> champ de l'API (notation pointée acceptée : « attributes.title »). */
  fieldMap: Partial<Record<OutgoingField, string>>
  /** Statut de l'éditeur -> valeur attendue par l'API. */
  statusMap?: Partial<Record<ContentStatus, string>>
  response: {
    /** Où trouver la liste dans la réponse de « list » (vide = la réponse est la liste). */
    listPath?: string
    /** Où trouver l'objet dans une réponse unitaire (ex. « data »). */
    itemPath?: string
    id: string
    url?: string
    modifiedAt?: string
    title?: string
    status?: string
    html?: string
    slug?: string
  }
  /** Le site garde des brouillons (référence commune entre postes). */
  remoteDrafts: boolean
  /** Le site publie seul à la date prévue. */
  scheduling: boolean
  previewUrlTemplate?: string
}

export type OutgoingField =
  | 'title' | 'slug' | 'html' | 'blocks' | 'status' | 'publishAt' | 'excerpt' | 'locale'
  | 'categories' | 'tags' | 'coverId' | 'coverUrl' | 'seoTitle' | 'seoDescription' | 'seoImage'
  | 'startAt' | 'endAt' | 'allDay' | 'location' | 'eventType' | 'registrationUrl' | 'parentId'
  | 'inMenu' | 'menuLabel' | 'menuOrder' | 'isHome'
  // Filtres du site (B13) : date retenue, noms et slugs lisibles des catégories et tags.
  | 'date' | 'categoryNames' | 'categorySlugs' | 'tagNames' | 'tagSlugs'

export function getPath(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj
  return path.split('.').reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), obj)
}

export function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.')
  let o = obj
  for (const k of keys.slice(0, -1)) {
    if (typeof o[k] !== 'object' || o[k] === null) o[k] = {}
    o = o[k] as Record<string, unknown>
  }
  o[keys[keys.length - 1]] = value
}

function parseRoute(route: Route, id?: string): { method: string; path: string } {
  const m = route.trim().match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\S+)$/i)
  if (!m) throw new ConnectorError(`Route mal formée : « ${route} » (attendu : « POST /chemin »).`)
  let path = m[2]
  if (path.includes('{id}')) {
    if (!id) throw new ConnectorError(`La route « ${route} » attend un identifiant.`)
    path = path.replace('{id}', encodeURIComponent(id))
  }
  return { method: m[1].toUpperCase(), path }
}

export class RestConnector implements Connector {
  constructor(
    private s: RestSettings,
    private secret: string,
    private ctx: ConnectorContext
  ) {}

  describe(): Capabilities {
    return {
      contentTypes: Object.keys(this.s.routes) as ContentType[],
      taxonomies: !!this.s.taxonomyRoutes,
      remoteDrafts: this.s.remoteDrafts,
      scheduling: this.s.scheduling,
      outputs: ['html', 'blocks'],
      preview: !!this.s.previewUrlTemplate,
      pull: Object.values(this.s.routes).some((r) => r?.list && r?.get)
    }
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json', ...extra }
    const a = this.s.auth
    if (a.type === 'bearer') h.Authorization = `Bearer ${this.secret}`
    if (a.type === 'header') h[a.headerName || 'X-API-Key'] = this.secret
    if (a.type === 'basic') h.Authorization = 'Basic ' + Buffer.from(`${a.username ?? ''}:${this.secret}`).toString('base64')
    return h
  }

  private async call<T>(route: Route, opts: { id?: string; body?: unknown; form?: FormData; step: string; query?: string }): Promise<T> {
    const { method, path } = parseRoute(route, opts.id)
    const url = this.s.baseUrl.replace(/\/+$/, '') + path + (opts.query ? (path.includes('?') ? '&' : '?') + opts.query : '')
    const init: RequestInit & { step: string } = { method, step: opts.step, headers: this.headers() }
    if (opts.form) init.body = opts.form
    else if (opts.body !== undefined) {
      init.body = JSON.stringify(opts.body)
      init.headers = this.headers({ 'Content-Type': 'application/json' })
    }
    return (await httpJson<T>(this.ctx, url, init)).data
  }

  private routesFor(type: ContentType): RestTypeRoutes {
    const r = this.s.routes[type]
    if (!r) throw new ConnectorError(`Aucune route déclarée pour le type « ${type} » dans les réglages du connecteur.`)
    return r
  }

  private item(data: unknown): Record<string, unknown> {
    return (getPath(data, this.s.response.itemPath) ?? {}) as Record<string, unknown>
  }

  private ref(data: unknown): RemoteRef {
    const it = this.item(data)
    const id = getPath(it, this.s.response.id)
    if (id === undefined || id === null) throw new ConnectorError(`Réponse du site sans identifiant (champ « ${this.s.response.id} »).`)
    return {
      id: String(id),
      url: getPath(it, this.s.response.url) as string | undefined,
      modifiedAt: getPath(it, this.s.response.modifiedAt) as string | undefined
    }
  }

  private statusOut(st: ContentStatus): string {
    return this.s.statusMap?.[st] ?? st
  }
  private statusIn(v: unknown): ContentStatus {
    const map = this.s.statusMap ?? {}
    const found = (Object.keys(map) as ContentStatus[]).find((k) => map[k] === v)
    return found ?? (['draft', 'scheduled', 'published', 'archived'].includes(String(v)) ? (v as ContentStatus) : 'draft')
  }

  async connect() {
    const first = Object.entries(this.s.routes).find(([, r]) => r?.list)
    if (first) await this.call(first[1]!.list!, { step: 'Connexion' })
    return { account: this.s.auth.username || 'compte API' }
  }

  async listRemote(type: ContentType): Promise<RemoteItem[]> {
    const r = this.routesFor(type)
    if (!r.list) return []
    const data = await this.call<unknown>(r.list, { step: 'Liste des contenus du site' })
    const list = getPath(data, this.s.response.listPath)
    if (!Array.isArray(list)) throw new ConnectorError('La réponse de la liste n’est pas un tableau : vérifiez le chemin de liste dans les réglages.')
    return list.map((it) => ({
      id: String(getPath(it, this.s.response.id)),
      type,
      title: String(getPath(it, this.s.response.title ?? this.s.fieldMap.title ?? 'title') ?? ''),
      status: this.statusIn(getPath(it, this.s.response.status ?? this.s.fieldMap.status ?? 'status')),
      url: getPath(it, this.s.response.url) as string | undefined,
      modifiedAt: getPath(it, this.s.response.modifiedAt) as string | undefined
    }))
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    const r = this.routesFor(type)
    if (!r.get) throw new ConnectorError('Aucune route de lecture déclarée.')
    const data = await this.call<unknown>(r.get, { id, step: 'Récupération' })
    const it = this.item(data)
    const f = this.s.fieldMap
    return {
      id, type,
      title: String(getPath(it, this.s.response.title ?? f.title ?? 'title') ?? ''),
      slug: String(getPath(it, this.s.response.slug ?? f.slug ?? 'slug') ?? ''),
      html: String(getPath(it, this.s.response.html ?? f.html ?? 'html') ?? ''),
      status: this.statusIn(getPath(it, this.s.response.status ?? f.status ?? 'status')),
      url: getPath(it, this.s.response.url) as string | undefined,
      modifiedAt: getPath(it, this.s.response.modifiedAt) as string | undefined
    }
  }

  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    if (!this.s.mediaRoute) throw new ConnectorError("Ce site n'a pas de route d'envoi des médias : déclarez-la dans les réglages.", `Envoi du média ${file.fileName}`)
    const form = new FormData()
    form.append('file', new Blob([await fs.readFile(file.path)], { type: file.mime }), file.fileName)
    form.append('alt', file.alt)
    if (file.caption) form.append('caption', file.caption)
    const data = await this.call<unknown>(this.s.mediaRoute, { form, step: `Envoi du média ${file.fileName}` })
    return { ...this.ref(data), hash: file.sha256 }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    const route = this.s.taxonomyRoutes?.[term.kind]
    if (!route) return { id: term.slug } // le site reçoit alors le slug comme référence
    if (term.remote?.id) return term.remote
    const data = await this.call<unknown>(route, { body: { name: term.name, slug: term.slug, description: term.description }, step: `Taxonomie « ${term.name} »` })
    return this.ref(data)
  }

  buildBody(out: OutgoingContent, opts: PushOptions): Record<string, unknown> {
    const c = out.content
    const values: Partial<Record<OutgoingField, unknown>> = {
      title: c.title, slug: c.slug, status: this.statusOut(opts.status), publishAt: opts.publishAt, locale: c.locale,
      html: out.output === 'html' || !this.s.fieldMap.blocks ? out.html : undefined,
      blocks: out.output === 'blocks' ? out.blocksJson : undefined,
      seoTitle: out.seo.title, seoDescription: out.seo.description, seoImage: out.seo.imageUrl
    }
    if (c.type === 'article') Object.assign(values, { excerpt: c.excerpt, categories: out.remoteCategoryIds, tags: out.remoteTagIds, coverId: out.remoteCoverId, coverUrl: out.remoteCoverUrl })
    if (c.type === 'event') Object.assign(values, { startAt: c.startAt, endAt: c.endAt, allDay: c.allDay, location: c.location, eventType: c.eventType, registrationUrl: c.registrationUrl, categories: out.remoteCategoryIds })
    if (c.type === 'page')
      Object.assign(values, { parentId: out.remoteParentId, inMenu: out.menu?.show ?? false, menuLabel: out.menu?.label, menuOrder: out.menu?.order, isHome: out.isHome ?? false })
    if (c.type !== 'page') {
      const cats = out.terms?.categories ?? []
      const tags = c.type === 'article' ? (out.terms?.tags ?? []) : []
      Object.assign(values, { date: out.date, categoryNames: cats.map((t) => t.name), categorySlugs: cats.map((t) => t.slug), tagNames: tags.map((t) => t.name), tagSlugs: tags.map((t) => t.slug) })
    }
    const body: Record<string, unknown> = {}
    for (const [field, target] of Object.entries(this.s.fieldMap)) {
      const v = values[field as OutgoingField]
      if (target && v !== undefined) setPath(body, target, v)
    }
    return body
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const r = this.routesFor(out.content.type)
    const body = this.buildBody(out, opts)
    const existing = out.content.remote?.id
    const data = existing && r.update
      ? await this.call<unknown>(r.update, { id: existing, body, step: 'Envoi du contenu' })
      : await this.call<unknown>(r.create, { body, step: 'Envoi du contenu' })
    return this.ref(data)
  }

  async syncMenu(items: MenuItemOut[]): Promise<string> {
    if (!this.s.menuRoute) throw new ConnectorError('Aucune route de menu déclarée (réglage « menuRoute » du connecteur).', 'Menu')
    const clean = (nodes: MenuItemOut[]): unknown[] => nodes.map((n) => ({ id: n.remoteId, label: n.label, url: n.url, children: clean(n.children) }))
    await this.call(this.s.menuRoute, { body: { items: clean(items) }, step: 'Menu' })
    return 'Menu envoyé au site.'
  }

  async previewUrl(content: Content): Promise<string | undefined> {
    if (!this.s.previewUrlTemplate || !content.remote?.id) return undefined
    return this.s.previewUrlTemplate.replace('{id}', encodeURIComponent(content.remote.id)).replace('{slug}', encodeURIComponent(content.slug))
  }

  async remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined> {
    const r = this.s.routes[type]
    if (!r?.get || !this.s.response.modifiedAt) return undefined
    const data = await this.call<unknown>(r.get, { id, step: 'Vérification des modifications' })
    return getPath(this.item(data), this.s.response.modifiedAt) as string | undefined
  }

  async unpublish(type: ContentType, id: string): Promise<void> {
    const r = this.routesFor(type)
    if (!r.update || !this.s.fieldMap.status) throw new ConnectorError('Dépublication impossible : aucune route de mise à jour ou champ de statut.')
    const body: Record<string, unknown> = {}
    setPath(body, this.s.fieldMap.status, this.statusOut('draft'))
    await this.call(r.update, { id, body, step: 'Dépublication' })
  }

  async delete(type: ContentType, id: string): Promise<void> {
    const r = this.routesFor(type)
    if (!r.delete) throw new ConnectorError('Aucune route de suppression déclarée.')
    await this.call(r.delete, { id, step: 'Suppression' })
  }
}
