// Connecteur Joomla (lot 2) : API Web Services de Joomla 4 et 5 (/api/index.php/v1), jeton d'API d'un compte Super Utilisateur ou habilité.
// Joomla n'a pas de type « page » : les pages sont des articles rangés dans une catégorie dédiée (réglage « Catégorie des pages »).
// [Hypothèse] Médias : point d'accès /media/files (Joomla 4.1 et plus), adaptateur « local-images ». À vérifier sur le site du client.
import { promises as fs } from 'node:fs'
import { posix } from 'node:path'
import type { Content, ContentStatus, ContentType, RemoteRef, Taxonomy } from '@shared/model'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError, httpJson } from './types'

export interface JoomlaSettings {
  /** URL du site, ex. https://www.exemple.fr */
  baseUrl: string
  /** Identifiant numérique de la catégorie par défaut des articles (obligatoire pour Joomla). */
  articlesCategoryId: string
  /** Catégorie où ranger les pages (sinon celle des articles). */
  pagesCategoryId?: string
  /** Dossier des images dans la médiathèque (sous /images). */
  mediaFolder?: string
  /** Code langue Joomla (« * » = toutes les langues). */
  language?: string
}

interface JItem<A> {
  id: string
  type: string
  attributes: A
}
interface JArticle {
  id?: number
  title: string
  alias: string
  state: number
  catid?: number
  text?: string
  articletext?: string
  introtext?: string
  fulltext?: string
  metadesc?: string
  created?: string
  modified?: string
  publish_up?: string | null
  tags?: Record<string, string> | number[]
}

/** Joomla : 1 publié, 0 dépublié, 2 archivé, -2 corbeille. */
const STATE_TO_J: Record<ContentStatus, number> = { draft: 0, scheduled: 1, published: 1, archived: 2 }
function stateFromJ(state: number, publishUp?: string | null): ContentStatus {
  if (state === 1) return publishUp && Date.parse(fromJDate(publishUp) ?? '') > Date.now() ? 'scheduled' : 'published'
  if (state === 2) return 'archived'
  return 'draft'
}

/** Joomla stocke les dates en UTC au format « 2026-12-17 21:00:00 ». */
export function toJDate(iso: string): string {
  return new Date(iso).toISOString().slice(0, 19).replace('T', ' ')
}
function fromJDate(s: string | null | undefined): string | undefined {
  if (!s || s.startsWith('0000')) return undefined
  const d = new Date(s.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z'))
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

export class JoomlaConnector implements Connector {
  constructor(
    private s: JoomlaSettings,
    private token: string,
    private ctx: ConnectorContext
  ) {
    if (!token) throw new ConnectorError('Jeton d’API Joomla manquant (profil utilisateur > onglet « Jeton d’API »).')
    if (!s.articlesCategoryId) throw new ConnectorError('Catégorie des articles manquante : indiquez son identifiant numérique.')
  }

  describe(): Capabilities {
    return { contentTypes: ['article', 'page'], taxonomies: true, remoteDrafts: true, scheduling: true, outputs: ['html'], preview: true, pull: true }
  }

  private site() {
    return this.s.baseUrl.replace(/\/+$/, '')
  }

  private url(path: string, query: Record<string, string | number | undefined> = {}) {
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${encodeURIComponent(k).replace(/%5B/g, '[').replace(/%5D/g, ']')}=${encodeURIComponent(String(v))}`)
      .join('&')
    return `${this.site()}/api/index.php/v1${path}${qs ? '?' + qs : ''}`
  }

  private req<T>(url: string, init: RequestInit & { step?: string } = {}) {
    return httpJson<T>(this.ctx, url, {
      ...init,
      headers: { 'X-Joomla-Token': this.token, Accept: 'application/vnd.api+json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) }
    })
  }

  private categoryFor(type: ContentType): number {
    if (type === 'event') throw new ConnectorError('Joomla n’a pas de type « événement » : publiez les événements par un autre connecteur.')
    return Number(type === 'page' ? this.s.pagesCategoryId || this.s.articlesCategoryId : this.s.articlesCategoryId)
  }

  private publicUrl(id: string | number, catid?: number) {
    return `${this.site()}/index.php?option=com_content&view=article&id=${id}${catid ? `&catid=${catid}` : ''}`
  }

  async connect() {
    // Lire la catégorie configurée vérifie à la fois le jeton, l'API et le réglage.
    const { data } = await this.req<{ data: JItem<{ title: string }> }>(this.url(`/content/categories/${this.s.articlesCategoryId}`), { step: 'Connexion' })
    return { account: `Joomla · catégorie « ${data.data.attributes.title} »` }
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    const catid = this.categoryFor(type)
    const items: RemoteItem[] = []
    const pageCat = this.s.pagesCategoryId && this.s.pagesCategoryId !== this.s.articlesCategoryId ? Number(this.s.pagesCategoryId) : undefined
    for (let offset = 0; offset < 5000; offset += 100) {
      const { data } = await this.req<{ data: JItem<JArticle>[]; links?: { next?: string } }>(
        this.url('/content/articles', {
          'page[limit]': 100,
          'page[offset]': offset,
          'filter[category]': type === 'page' || !pageCat ? catid : undefined,
          'filter[state]': opts.status && opts.status !== 'any' ? STATE_TO_J[opts.status] : undefined,
          'filter[search]': opts.search
        }),
        { step: 'Liste des contenus du site' }
      )
      for (const it of data.data) {
        const a = it.attributes
        if (type === 'article' && pageCat && a.catid === pageCat) continue
        items.push({ id: String(it.id), type, title: a.title, status: stateFromJ(a.state, a.publish_up), url: this.publicUrl(it.id, a.catid), modifiedAt: fromJDate(a.modified), date: fromJDate(a.publish_up ?? a.created) })
      }
      if (!data.links?.next || data.data.length < 100) break
    }
    return items
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    const { data } = await this.req<{ data: JItem<JArticle> }>(this.url(`/content/articles/${id}`), { step: 'Récupération' })
    const a = data.data.attributes
    const html = a.text ?? a.articletext ?? [a.introtext, a.fulltext].filter(Boolean).join('<hr id="system-readmore">')
    const tags = Array.isArray(a.tags) ? a.tags.map(String) : a.tags ? Object.keys(a.tags) : undefined
    return {
      id: String(data.data.id), type, title: a.title, slug: a.alias, html: html ?? '', status: stateFromJ(a.state, a.publish_up),
      excerpt: a.metadesc || undefined, date: fromJDate(a.publish_up ?? a.created), modifiedAt: fromJDate(a.modified), url: this.publicUrl(data.data.id, a.catid),
      categoryRemoteIds: a.catid ? [String(a.catid)] : undefined, tagRemoteIds: tags
    }
  }

  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const folder = (this.s.mediaFolder ?? 'editeur').replace(/^\/+|\/+$/g, '')
    const safeName = file.fileName.replace(/[^\w.-]+/g, '-')
    const rel = posix.join(folder, safeName)
    const content = (await fs.readFile(file.path)).toString('base64')
    await this.req(this.url('/media/files'), {
      method: 'POST',
      step: `Envoi du média ${file.fileName}`,
      body: JSON.stringify({ path: `local-images:/${rel}`, content, override: true })
    })
    return { id: `local-images:/${rel}`, url: `${this.site()}/images/${rel}`, hash: file.sha256 }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    if (term.remote?.id) return term.remote
    const step = `${term.kind === 'category' ? 'Catégorie' : 'Tag'} « ${term.name} »`
    const path = term.kind === 'category' ? '/content/categories' : '/tags'
    const { data: found } = await this.req<{ data: JItem<{ alias: string }>[] }>(this.url(path, { 'filter[search]': term.name, 'page[limit]': 100 }), { step })
    const hit = found.data.find((t) => t.attributes.alias === term.slug)
    if (hit) return { id: String(hit.id) }
    const body: Record<string, unknown> = { title: term.name, alias: term.slug, description: term.description ?? '', published: 1, language: this.s.language || '*' }
    if (term.kind === 'category') Object.assign(body, { extension: 'com_content', parent_id: 1 })
    else body.parent_id = 1
    const { data } = await this.req<{ data: JItem<unknown> }>(this.url(path), { method: 'POST', step, body: JSON.stringify(body) })
    return { id: String(data.data.id) }
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const c = out.content
    // Joomla : catégorie unique par article. On prend la première catégorie choisie, sinon celle des réglages.
    const catid = c.type === 'article' && out.remoteCategoryIds[0] ? Number(out.remoteCategoryIds[0]) : this.categoryFor(c.type)
    const body: Record<string, unknown> = {
      title: c.title,
      alias: c.slug,
      articletext: out.html,
      catid,
      state: STATE_TO_J[opts.status],
      language: this.s.language || '*',
      metadesc: out.seo.description,
      featured: 0
    }
    if (opts.status === 'scheduled') {
      if (!opts.publishAt) throw new ConnectorError('Date de programmation manquante.', 'Publication')
      body.publish_up = toJDate(opts.publishAt)
    }
    if (c.type === 'article') {
      body.tags = out.remoteTagIds.map(Number)
      if (out.remoteCoverUrl) body.images = { image_intro: out.remoteCoverUrl, image_fulltext: out.remoteCoverUrl, image_intro_alt: '', image_fulltext_alt: '' }
    }
    const { data } = await this.req<{ data: JItem<JArticle> }>(this.url(c.remote?.id ? `/content/articles/${c.remote.id}` : '/content/articles'), {
      method: c.remote?.id ? 'PATCH' : 'POST', step: 'Envoi du contenu', body: JSON.stringify(body)
    })
    const a = data.data.attributes
    return { id: String(data.data.id), url: this.publicUrl(data.data.id, catid), modifiedAt: fromJDate(a.modified), publishedAt: fromJDate(a.publish_up ?? a.created) }
  }

  async previewUrl(content: Content): Promise<string | undefined> {
    // Un article dépublié ne s'affiche qu'à une personne connectée au site avec les droits d'édition.
    return content.remote?.id ? this.publicUrl(content.remote.id) : undefined
  }

  async remoteModifiedAt(_type: ContentType, id: string): Promise<string | undefined> {
    const { data } = await this.req<{ data: JItem<JArticle> }>(this.url(`/content/articles/${id}`), { step: 'Vérification des modifications' })
    return fromJDate(data.data.attributes.modified)
  }

  async unpublish(_type: ContentType, id: string): Promise<void> {
    await this.req(this.url(`/content/articles/${id}`), { method: 'PATCH', step: 'Dépublication', body: JSON.stringify({ state: 0 }) })
  }

  async delete(_type: ContentType, id: string): Promise<void> {
    // Corbeille Joomla (récupérable côté site), pas de suppression définitive.
    await this.req(this.url(`/content/articles/${id}`), { method: 'PATCH', step: 'Suppression', body: JSON.stringify({ state: -2 }) })
  }
}
