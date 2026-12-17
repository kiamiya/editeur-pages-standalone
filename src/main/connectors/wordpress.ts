// Connecteur WordPress (lot 1) : API REST intégrée /wp-json/wp/v2/, authentification par mot de passe d'application.
import { promises as fs } from 'node:fs'
import type { Content, ContentStatus, ContentType, EventContent, RemoteRef, Taxonomy } from '@shared/model'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, MenuItemOut, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError, httpJson } from './types'
import { cptEventFields, cptMeta, defaultTimeZone, fromUtcDateTime, tecBody, tecEventFields, type TecEvent, type WpEventSettings } from './wpEvents'

export interface WordPressSettings {
  /** URL du site, ex. https://www.exemple.fr */
  baseUrl: string
  username: string
  /** Racine de l'API si elle n'est pas /wp-json (ex. https://site/?rest_route=). */
  apiRoot?: string
  /** Extension d'agenda qui fournit les événements (voir wpEvents.ts). */
  events?: WpEventSettings
  /** Ancien réglage (avant le panneau « Outils connectés ») : équivaut à events = { mode: 'cpt', restBase }. */
  eventsRestBase?: string
  /** Menu de navigation tenu à jour par l'éditeur (B05), identifiant WordPress (Apparence > Menus). */
  menuId?: string
}

interface WpMenuItem {
  id: number
  title: { rendered: string; raw?: string }
  object: string
  object_id: number
  parent: number
  menu_order: number
}

interface WpPost {
  id: number
  link: string
  slug: string
  status: string
  date_gmt: string
  modified_gmt: string
  title: { rendered: string; raw?: string }
  content: { rendered: string; raw?: string }
  excerpt?: { rendered: string; raw?: string }
  categories?: number[]
  tags?: number[]
  meta?: Record<string, unknown>
}

const STATUS_TO_WP: Record<ContentStatus, string> = { draft: 'draft', scheduled: 'future', published: 'publish', archived: 'private' }
const STATUS_FROM_WP: Record<string, ContentStatus> = { draft: 'draft', pending: 'draft', future: 'scheduled', publish: 'published', private: 'archived' }

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

/** WordPress attend des dates GMT sans fuseau : 2026-12-17T21:00:00 */
function toWpGmt(iso: string): string {
  return new Date(iso).toISOString().slice(0, 19)
}
function fromWpGmt(s: string | undefined): string | undefined {
  if (!s) return undefined
  const d = new Date(s + 'Z')
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

export class WordPressConnector implements Connector {
  private auth: string
  private events: WpEventSettings
  private tz: string

  constructor(
    private settings: WordPressSettings,
    appPassword: string,
    private ctx: ConnectorContext
  ) {
    if (!settings.username || !appPassword) throw new ConnectorError('Identifiant ou mot de passe d’application manquant.')
    this.auth = 'Basic ' + Buffer.from(`${settings.username}:${appPassword.replace(/\s+/g, '')}`).toString('base64')
    this.events = settings.events?.mode
      ? settings.events
      : settings.eventsRestBase
        ? { mode: 'cpt', restBase: settings.eventsRestBase }
        : { mode: 'none' }
    this.tz = this.events.timeZone || defaultTimeZone()
  }

  private get eventMode() {
    return this.events.mode ?? 'none'
  }

  /** Les événements passent par l'API de The Events Calendar. */
  private tec(type: ContentType) {
    return type === 'event' && this.eventMode === 'tec'
  }

  describe(): Capabilities {
    return {
      contentTypes: this.eventMode === 'none' ? ['article', 'page'] : ['article', 'page', 'event'],
      taxonomies: true,
      remoteDrafts: true,
      scheduling: true,
      outputs: ['html'],
      preview: true,
      pull: true
    }
  }

  private url(path: string, query: Record<string, string | number | undefined> = {}, namespace = 'wp/v2'): string {
    const root = (this.settings.apiRoot || this.settings.baseUrl.replace(/\/+$/, '') + '/wp-json').replace(/\/+$/, '')
    let u = `${root}/${namespace}${path}`
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&')
    if (qs) u += (u.includes('?') ? '&' : '?') + qs
    return u
  }

  private base(type: ContentType): string {
    if (type === 'article') return '/posts'
    if (type === 'page') return '/pages'
    if (this.eventMode === 'cpt' && this.events.restBase) return '/' + this.events.restBase.replace(/^\/+/, '')
    throw new ConnectorError(
      this.eventMode === 'cpt'
        ? 'Base REST du type « événement » manquante (Outils connectés › WordPress › Extension d’agenda).'
        : "Ce site WordPress n'a pas d'extension d'agenda configurée (Outils connectés › WordPress › Extension d’agenda)."
    )
  }

  /** Adresse de l'API The Events Calendar. */
  private tecUrl(path = '', query: Record<string, string | number | undefined> = {}) {
    return this.url('/events' + path, query, 'tribe/events/v1')
  }

  private req<T>(url: string, init: RequestInit & { step?: string } = {}) {
    return httpJson<T>(this.ctx, url, { ...init, headers: { Authorization: this.auth, Accept: 'application/json', ...(init.headers ?? {}) } })
  }

  async connect() {
    const { data } = await this.req<{ name: string; slug: string }>(this.url('/users/me', { context: 'edit' }), { step: 'Connexion' })
    return { account: data.name || data.slug }
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    if (this.tec(type)) return this.tecList(opts)
    const items: RemoteItem[] = []
    const status = !opts.status || opts.status === 'any' ? 'publish,future,draft,pending,private' : STATUS_TO_WP[opts.status]
    for (let page = 1; page <= 50; page++) {
      const { data, headers } = await this.req<WpPost[]>(
        this.url(this.base(type), { per_page: 100, page, status, search: opts.search, context: 'edit', _fields: 'id,link,status,title,modified_gmt,date_gmt' }),
        { step: 'Liste des contenus du site' }
      )
      for (const p of data) {
        items.push({
          id: String(p.id), type, title: decodeEntities(p.title.raw ?? p.title.rendered), status: STATUS_FROM_WP[p.status] ?? 'draft',
          url: p.link, modifiedAt: fromWpGmt(p.modified_gmt), date: fromWpGmt(p.date_gmt)
        })
      }
      const totalPages = Number(headers.get('x-wp-totalpages') ?? '1')
      if (page >= totalPages) break
    }
    return items
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    if (this.tec(type)) return this.tecPull(id)
    const { data: p } = await this.req<WpPost>(this.url(`${this.base(type)}/${id}`, { context: 'edit' }), { step: 'Récupération' })
    const ev = type === 'event' ? cptEventFields(p.meta, this.events, this.tz) : undefined
    return {
      event: ev?.startAt ? { startAt: ev.startAt, endAt: ev.endAt ?? ev.startAt, allDay: ev.allDay ?? false, location: ev.location, registrationUrl: ev.registrationUrl } : undefined,
      id: String(p.id), type, title: decodeEntities(p.title.raw ?? p.title.rendered), slug: p.slug,
      html: p.content.rendered, status: STATUS_FROM_WP[p.status] ?? 'draft',
      excerpt: p.excerpt ? decodeEntities((p.excerpt.raw ?? p.excerpt.rendered).replace(/<[^>]*>/g, '').trim()) : undefined,
      date: fromWpGmt(p.date_gmt), modifiedAt: fromWpGmt(p.modified_gmt), url: p.link,
      categoryRemoteIds: p.categories?.map(String), tagRemoteIds: p.tags?.map(String)
    }
  }

  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const body = await fs.readFile(file.path)
    const safeName = file.fileName.replace(/[^\w.-]+/g, '-')
    const { data } = await this.req<{ id: number; source_url: string; modified_gmt: string }>(this.url('/media'), {
      method: 'POST',
      step: `Envoi du média ${file.fileName}`,
      headers: { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename="${safeName}"` },
      body
    })
    await this.req(this.url(`/media/${data.id}`), {
      method: 'POST',
      step: `Texte alternatif de ${file.fileName}`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alt_text: file.alt, caption: file.caption ?? '' })
    })
    return { id: String(data.id), url: data.source_url, modifiedAt: fromWpGmt(data.modified_gmt), hash: file.sha256 }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    const path = term.kind === 'category' ? '/categories' : '/tags'
    const step = `${term.kind === 'category' ? 'Catégorie' : 'Tag'} « ${term.name} »`
    if (term.remote?.id) return term.remote
    const { data: found } = await this.req<{ id: number; link: string }[]>(this.url(path, { slug: term.slug }), { step })
    if (found.length) return { id: String(found[0].id), url: found[0].link }
    const body: Record<string, unknown> = { name: term.name, slug: term.slug, description: term.description ?? '' }
    const { data } = await this.req<{ id: number; link: string }>(this.url(path), {
      method: 'POST', step, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    return { id: String(data.id), url: data.link }
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const c = out.content
    if (c.type === 'event' && this.tec('event')) return this.tecPush(c, out, opts)
    const body: Record<string, unknown> = {
      title: c.title,
      slug: c.slug,
      content: out.html,
      status: STATUS_TO_WP[opts.status]
    }
    if (opts.status === 'scheduled') {
      if (!opts.publishAt) throw new ConnectorError('Date de programmation manquante.', 'Publication')
      body.date_gmt = toWpGmt(opts.publishAt)
    }
    if (c.type === 'article') {
      body.excerpt = c.excerpt
      body.categories = out.remoteCategoryIds.map(Number)
      body.tags = out.remoteTagIds.map(Number)
      if (out.remoteCoverId) body.featured_media = Number(out.remoteCoverId)
    }
    if (c.type === 'page' && out.remoteParentId) body.parent = Number(out.remoteParentId)
    if (c.type === 'event') {
      const meta = cptMeta(c, this.events, this.tz)
      if (Object.keys(meta).length) body.meta = meta
    }
    if (c.type === 'page' && out.menu?.order !== undefined) body.menu_order = out.menu.order
    const path = c.remote?.id ? `${this.base(c.type)}/${c.remote.id}` : this.base(c.type)
    const { data } = await this.req<WpPost>(this.url(path), {
      method: 'POST', step: 'Envoi du contenu', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    if (out.isHome && opts.status === 'published') await this.setFrontPage(data.id)
    return { id: String(data.id), url: data.link, modifiedAt: fromWpGmt(data.modified_gmt), publishedAt: fromWpGmt(data.date_gmt) }
  }

  /**
   * Page d'accueil (B10) : désigne la page comme page d'accueil statique du site.
   * Demande le droit « gérer les options » ; sans lui, la publication réussit et l'utilisateur est prévenu.
   */
  private async setFrontPage(id: number) {
    try {
      await this.req(this.url('/settings'), {
        method: 'POST', step: 'Page d’accueil', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ show_on_front: 'page', page_on_front: id })
      })
    } catch (e) {
      this.ctx.log?.(`Page publiée, mais non désignée comme page d’accueil du site (${(e as Error).message}) : à régler dans Réglages > Lecture.`)
    }
  }

  async listMenus(): Promise<{ id: string; name: string }[]> {
    const { data } = await this.req<{ id: number; name: string }[]>(this.url('/menus', { per_page: 100, _fields: 'id,name' }), { step: 'Menus du site' })
    return data.map((m) => ({ id: String(m.id), name: decodeEntities(m.name) }))
  }

  async syncMenu(items: MenuItemOut[], managedRemoteIds: string[]): Promise<string> {
    const menuId = this.settings.menuId
    if (!menuId) throw new ConnectorError('Choisissez d’abord le menu WordPress à tenir à jour.', 'Menu')
    const step = 'Menu'
    const existing: WpMenuItem[] = []
    for (let page = 1; ; page++) {
      const { data, headers } = await this.req<WpMenuItem[]>(this.url('/menu-items', { menus: menuId, per_page: 100, page, context: 'edit' }), { step })
      existing.push(...data)
      if (page >= Number(headers.get('X-WP-TotalPages') ?? 1)) break
    }
    const byPage = new Map(existing.filter((i) => i.object === 'page').map((i) => [String(i.object_id), i]))
    const kept = new Set<number>()
    let order = 0
    let created = 0
    let updated = 0
    let skipped = 0
    const walk = async (nodes: MenuItemOut[], parent: number) => {
      for (const n of nodes) {
        if (!n.remoteId) {
          // Page pas encore publiée : ses sous-pages remontent d'un niveau.
          skipped++
          await walk(n.children, parent)
          continue
        }
        order++
        const body = { title: n.label, type: 'post_type', object: 'page', object_id: Number(n.remoteId), parent, menu_order: order, menus: Number(menuId), status: 'publish' }
        const cur = byPage.get(n.remoteId)
        const unchanged = cur && (cur.title.raw ?? decodeEntities(cur.title.rendered)) === n.label && cur.parent === parent && cur.menu_order === order
        let id: number
        if (cur && unchanged) id = cur.id
        else {
          const { data } = await this.req<WpMenuItem>(this.url(cur ? `/menu-items/${cur.id}` : '/menu-items'), {
            method: 'POST', step, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
          })
          id = data.id
          if (cur) updated++
          else created++
        }
        kept.add(id)
        await walk(n.children, id)
      }
    }
    await walk(items, 0)
    const managed = new Set(managedRemoteIds)
    let removed = 0
    for (const it of existing) {
      if (it.object === 'page' && managed.has(String(it.object_id)) && !kept.has(it.id)) {
        await this.req(this.url(`/menu-items/${it.id}`, { force: 'true' }), { method: 'DELETE', step })
        removed++
      }
    }
    const parts = [`${created} entrée(s) ajoutée(s)`, `${updated} modifiée(s)`, `${removed} retirée(s)`]
    return `Menu du site mis à jour : ${parts.join(', ')}.` + (skipped ? ` ${skipped} page(s) non publiée(s) ignorée(s) : publiez-les puis recommencez.` : '')
  }

  async previewUrl(content: Content): Promise<string | undefined> {
    if (!content.remote?.id) return undefined
    if (this.tec(content.type)) {
      const { data } = await this.req<TecEvent>(this.tecUrl(`/${content.remote.id}`))
      return data.status === 'publish' ? data.url : data.url + (data.url.includes('?') ? '&' : '?') + 'preview=true'
    }
    const { data } = await this.req<WpPost>(this.url(`${this.base(content.type)}/${content.remote.id}`, { _fields: 'link,status' }))
    if (data.status === 'publish') return data.link
    // Lien d'aperçu WordPress : la personne doit être connectée au site dans son navigateur.
    return data.link + (data.link.includes('?') ? '&' : '?') + 'preview=true'
  }

  async remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined> {
    if (this.tec(type)) {
      const { data } = await this.req<TecEvent>(this.tecUrl(`/${id}`), { step: 'Vérification des modifications' })
      return fromUtcDateTime(data.modified_utc)
    }
    const { data } = await this.req<WpPost>(this.url(`${this.base(type)}/${id}`, { context: 'edit', _fields: 'modified_gmt' }), { step: 'Vérification des modifications' })
    return fromWpGmt(data.modified_gmt)
  }

  async unpublish(type: ContentType, id: string): Promise<void> {
    await this.req(this.tec(type) ? this.tecUrl(`/${id}`) : this.url(`${this.base(type)}/${id}`), {
      method: 'POST', step: 'Dépublication', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'draft' })
    })
  }

  async delete(type: ContentType, id: string): Promise<void> {
    // Corbeille WordPress (récupérable côté site), pas de suppression définitive.
    await this.req(this.tec(type) ? this.tecUrl(`/${id}`) : this.url(`${this.base(type)}/${id}`), { method: 'DELETE', step: 'Suppression' })
  }

  // ---------- The Events Calendar ----------

  private async tecList(opts: { status?: ContentStatus | 'any'; search?: string }): Promise<RemoteItem[]> {
    const items: RemoteItem[] = []
    const status = !opts.status || opts.status === 'any' ? 'publish,future,draft,pending,private' : STATUS_TO_WP[opts.status]
    for (let page = 1; page <= 50; page++) {
      // Par défaut l'API ne renvoie que les événements à venir : on part de loin pour tout lister.
      const { data } = await this.req<{ events: TecEvent[]; total_pages?: number }>(
        this.tecUrl('', { per_page: 50, page, status, search: opts.search, start_date: '2000-01-01 00:00:00' }),
        { step: 'Liste des événements du site' }
      )
      for (const e of data.events ?? []) {
        items.push({
          id: String(e.id), type: 'event', title: decodeEntities(e.title), status: STATUS_FROM_WP[e.status] ?? 'draft',
          url: e.url, modifiedAt: fromUtcDateTime(e.modified_utc), date: fromUtcDateTime(e.utc_start_date)
        })
      }
      if (page >= (data.total_pages ?? 1)) break
    }
    return items
  }

  private async tecPull(id: string): Promise<PulledContent> {
    const { data: e } = await this.req<TecEvent>(this.tecUrl(`/${id}`), { step: 'Récupération de l’événement' })
    return {
      id: String(e.id), type: 'event', title: decodeEntities(e.title), slug: e.slug, html: e.description ?? '',
      status: STATUS_FROM_WP[e.status] ?? 'draft', date: fromUtcDateTime(e.date_utc), modifiedAt: fromUtcDateTime(e.modified_utc), url: e.url,
      event: tecEventFields(e)
    }
  }

  private async tecPush(c: EventContent, out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    if (opts.status === 'scheduled' && !opts.publishAt) throw new ConnectorError('Date de programmation manquante.', 'Publication')
    const body = tecBody(c, out.html, STATUS_TO_WP[opts.status], this.tz, opts.publishAt)
    const { data } = await this.req<TecEvent>(this.tecUrl(c.remote?.id ? `/${c.remote.id}` : ''), {
      method: 'POST', step: 'Envoi de l’événement (The Events Calendar)', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    return { id: String(data.id), url: data.url, modifiedAt: fromUtcDateTime(data.modified_utc), publishedAt: fromUtcDateTime(data.date_utc) }
  }
}
