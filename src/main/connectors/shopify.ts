// Connecteur Shopify (lot 3) : pages et articles de blog de la boutique en ligne, via l'Admin API GraphQL.
// L'API REST Admin est « héritée » chez Shopify depuis 2024 : tout passe par GraphQL.
// Authentification, au choix :
//  - « jeton » : jeton d'accès Admin API (shpat_…) d'une application personnalisée créée avant 2026 dans l'admin ;
//  - « identifiants client » : application du Dev Dashboard installée sur la boutique ; l'éditeur échange
//    l'ID client (réglage) et le secret client (coffre) contre un jeton valable 24 h (client credentials grant).
import { promises as fs } from 'node:fs'
import type { Content, ContentStatus, ContentType, RemoteRef, Taxonomy } from '@shared/model'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError, httpJson } from './types'

export const SHOPIFY_API_VERSION = '2026-10'

export interface ShopifySettings {
  /** Adresse de la boutique : https://ma-boutique.myshopify.com */
  baseUrl: string
  authMode?: 'token' | 'clientCredentials'
  /** ID client de l'application (mode « identifiants client »). Le secret client reste dans le coffre. */
  clientId?: string
  /** Blog qui reçoit les articles (gid://shopify/Blog/…). Vide = premier blog de la boutique. */
  blogId?: string
  /** Nom d'auteur affiché sur les articles. */
  authorName?: string
  /** Domaine public de la boutique, pour les liens (ex. https://www.boutique.fr). Vide = adresse myshopify. */
  publicUrl?: string
  apiVersion?: string
}

interface ShopifyArticle {
  id: string
  title: string
  handle: string
  body?: string
  summary?: string | null
  isPublished: boolean
  publishedAt?: string | null
  updatedAt?: string
  tags?: string[]
  blog?: { handle: string }
}
interface ShopifyPage {
  id: string
  title: string
  handle: string
  body?: string
  isPublished: boolean
  publishedAt?: string | null
  updatedAt?: string
}

const ARTICLE_FIELDS = 'id title handle summary isPublished publishedAt updatedAt tags blog { handle }'
const PAGE_FIELDS = 'id title handle isPublished publishedAt updatedAt'

export class ShopifyConnector implements Connector {
  private token?: { value: string; expires: number }
  private blogCache?: { id: string; handle: string }

  constructor(
    private s: ShopifySettings,
    private secret: string,
    private ctx: ConnectorContext,
    /** Attente entre deux vérifications d'un fichier en cours de traitement (réduite dans les tests). */
    private pollDelayMs = 1000
  ) {}

  describe(): Capabilities {
    return { contentTypes: ['article', 'page'], taxonomies: true, remoteDrafts: true, scheduling: true, outputs: ['html'], preview: false, pull: true }
  }

  private get shopUrl(): string {
    return this.s.baseUrl.replace(/\/+$/, '')
  }

  private async accessToken(): Promise<string> {
    if ((this.s.authMode ?? 'token') === 'token') {
      if (!this.secret) throw new ConnectorError('Jeton d’accès Shopify manquant : renseignez-le dans les réglages du site.', 'Connexion')
      return this.secret
    }
    if (this.token && this.token.expires > Date.now() + 60_000) return this.token.value
    if (!this.s.clientId || !this.secret) throw new ConnectorError('ID client ou secret client Shopify manquant.', 'Connexion')
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: this.s.clientId, client_secret: this.secret })
    const { data } = await httpJson<{ access_token: string; expires_in?: number }>(this.ctx, `${this.shopUrl}/admin/oauth/access_token`, {
      method: 'POST', step: 'Connexion', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString()
    })
    if (!data?.access_token) throw new ConnectorError('Shopify n’a pas renvoyé de jeton : vérifiez que l’application est installée sur la boutique.', 'Connexion')
    this.token = { value: data.access_token, expires: Date.now() + (data.expires_in ?? 86399) * 1000 }
    return this.token.value
  }

  /** Appel GraphQL ; remonte les erreurs GraphQL et les userErrors en message lisible. */
  async gql<T>(query: string, variables: Record<string, unknown>, step: string): Promise<T> {
    const url = `${this.shopUrl}/admin/api/${this.s.apiVersion || SHOPIFY_API_VERSION}/graphql.json`
    const token = await this.accessToken()
    const { data } = await httpJson<{ data?: T; errors?: { message: string }[] }>(this.ctx, url, {
      method: 'POST', step, headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Shopify-Access-Token': token }, body: JSON.stringify({ query, variables })
    })
    if (data?.errors?.length) {
      const msg = data.errors.map((e) => e.message).join(' ; ')
      const hint = /access denied|scope/i.test(msg) ? ' Vérifiez les droits de l’application (write_content, write_files).' : ''
      throw new ConnectorError(`Erreur Shopify : ${msg}.${hint}`, step)
    }
    if (!data?.data) throw new ConnectorError('Réponse Shopify vide.', step)
    // userErrors : présents dans chaque mutation, au premier niveau du résultat
    for (const v of Object.values(data.data as Record<string, unknown>)) {
      const errs = (v as { userErrors?: { field?: string[]; message: string }[] } | null)?.userErrors
      if (errs?.length) throw new ConnectorError(`Shopify refuse l’envoi : ${errs.map((e) => (e.field?.length ? `${e.field.join('.')} : ` : '') + e.message).join(' ; ')}.`, step)
    }
    return data.data
  }

  private publicBase(): string {
    return (this.s.publicUrl || this.s.baseUrl).replace(/\/+$/, '')
  }

  private status(it: { isPublished: boolean; publishedAt?: string | null }): ContentStatus {
    if (!it.isPublished) return 'draft'
    return it.publishedAt && new Date(it.publishedAt).getTime() > Date.now() ? 'scheduled' : 'published'
  }

  private articleUrl(a: ShopifyArticle): string | undefined {
    return a.blog?.handle ? `${this.publicBase()}/blogs/${a.blog.handle}/${a.handle}` : undefined
  }
  private pageUrl(p: ShopifyPage): string {
    return `${this.publicBase()}/pages/${p.handle}`
  }

  private ensureType(type: ContentType): 'article' | 'page' {
    if (type === 'event') throw new ConnectorError('Shopify n’a pas de type « événement » : publiez les événements comme articles ou par un autre connecteur.')
    return type
  }

  private async blog(): Promise<{ id: string; handle: string }> {
    if (this.blogCache) return this.blogCache
    if (this.s.blogId) {
      const d = await this.gql<{ blog: { id: string; handle: string } | null }>('query($id: ID!) { blog(id: $id) { id handle } }', { id: this.s.blogId }, 'Blog de la boutique')
      if (!d.blog) throw new ConnectorError(`Blog introuvable (${this.s.blogId}) : vérifiez l’identifiant dans les réglages.`, 'Blog de la boutique')
      return (this.blogCache = d.blog)
    }
    const d = await this.gql<{ blogs: { nodes: { id: string; handle: string }[] } }>('{ blogs(first: 1) { nodes { id handle } } }', {}, 'Blog de la boutique')
    const b = d.blogs.nodes[0]
    if (!b) throw new ConnectorError('La boutique n’a aucun blog : créez-en un dans Shopify (Boutique en ligne › Articles de blog).', 'Blog de la boutique')
    return (this.blogCache = b)
  }

  async connect() {
    const d = await this.gql<{ shop: { name: string } }>('{ shop { name } }', {}, 'Connexion')
    return { account: d.shop.name }
  }

  async listRemote(type: ContentType, opts: { status?: ContentStatus | 'any'; search?: string } = {}): Promise<RemoteItem[]> {
    const t = this.ensureType(type)
    const items: RemoteItem[] = []
    let after: string | null = null
    const field = t === 'article' ? 'articles' : 'pages'
    const fields = t === 'article' ? ARTICLE_FIELDS : PAGE_FIELDS
    for (let i = 0; i < 50; i++) {
      const d: Record<string, { nodes: (ShopifyArticle & ShopifyPage)[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }> = await this.gql(
        `query($after: String, $query: String) { ${field}(first: 100, after: $after, query: $query) { nodes { ${fields} } pageInfo { hasNextPage endCursor } } }`,
        { after, query: opts.search ? `title:*${opts.search.replace(/[\\"]/g, '')}*` : null },
        'Liste des contenus du site'
      )
      for (const n of d[field].nodes) {
        const status = this.status(n)
        if (opts.status && opts.status !== 'any' && opts.status !== status) continue
        items.push({ id: n.id, type: t, title: n.title, status, url: t === 'article' ? this.articleUrl(n) : this.pageUrl(n), modifiedAt: n.updatedAt, date: n.publishedAt ?? undefined })
      }
      if (!d[field].pageInfo.hasNextPage) break
      after = d[field].pageInfo.endCursor
    }
    return items
  }

  async pull(type: ContentType, id: string): Promise<PulledContent> {
    const t = this.ensureType(type)
    if (t === 'article') {
      const d = await this.gql<{ article: ShopifyArticle | null }>(`query($id: ID!) { article(id: $id) { ${ARTICLE_FIELDS} body } }`, { id }, 'Récupération')
      const a = d.article
      if (!a) throw new ConnectorError('Article introuvable sur la boutique.', 'Récupération', 404)
      return {
        id: a.id, type: t, title: a.title, slug: a.handle, html: a.body ?? '', status: this.status(a), excerpt: a.summary ?? undefined,
        date: a.publishedAt ?? undefined, modifiedAt: a.updatedAt, url: this.articleUrl(a), tagRemoteIds: a.tags ?? []
      }
    }
    const d = await this.gql<{ page: ShopifyPage | null }>(`query($id: ID!) { page(id: $id) { ${PAGE_FIELDS} body } }`, { id }, 'Récupération')
    const p = d.page
    if (!p) throw new ConnectorError('Page introuvable sur la boutique.', 'Récupération', 404)
    return { id: p.id, type: t, title: p.title, slug: p.handle, html: p.body ?? '', status: this.status(p), date: p.publishedAt ?? undefined, modifiedAt: p.updatedAt, url: this.pageUrl(p) }
  }

  /** Envoi en trois temps : emplacement temporaire (stagedUploadsCreate), envoi du fichier, création du fichier (fileCreate). */
  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const step = `Envoi du média ${file.fileName}`
    const bytes = await fs.readFile(file.path)
    const isImage = file.mime.startsWith('image/')
    const staged = await this.gql<{ stagedUploadsCreate: { stagedTargets: { url: string; resourceUrl: string; parameters: { name: string; value: string }[] }[] } }>(
      `mutation($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } } }`,
      { input: [{ filename: file.fileName, mimeType: file.mime, resource: isImage ? 'IMAGE' : 'FILE', httpMethod: 'POST', fileSize: String(bytes.length) }] },
      step
    )
    const target = staged.stagedUploadsCreate.stagedTargets[0]
    if (!target) throw new ConnectorError('Shopify n’a pas fourni d’emplacement d’envoi.', step)
    const form = new FormData()
    for (const p of target.parameters) form.append(p.name, p.value)
    form.append('file', new Blob([bytes], { type: file.mime }), file.fileName)
    await httpJson(this.ctx, target.url, { method: 'POST', body: form, step })

    type FileNode = { id: string; fileStatus?: string; image?: { url: string } | null; url?: string | null }
    const created = await this.gql<{ fileCreate: { files: FileNode[] } }>(
      `mutation($files: [FileCreateInput!]!) { fileCreate(files: $files) { files { id fileStatus ... on MediaImage { image { url } } ... on GenericFile { url } } userErrors { field message } } }`,
      { files: [{ originalSource: target.resourceUrl, alt: file.alt, contentType: isImage ? 'IMAGE' : 'FILE', filename: file.fileName }] },
      step
    )
    let node = created.fileCreate.files[0]
    // L'URL publique n'existe qu'une fois le fichier traité : on attend quelques secondes au plus.
    for (let i = 0; i < 15 && node && !(node.image?.url || node.url); i++) {
      if (node.fileStatus === 'FAILED') throw new ConnectorError('Shopify n’a pas pu traiter le fichier (format ou taille refusés).', step)
      await new Promise((r) => setTimeout(r, this.pollDelayMs))
      const d = await this.gql<{ node: FileNode | null }>(
        `query($id: ID!) { node(id: $id) { ... on MediaImage { id fileStatus image { url } } ... on GenericFile { id fileStatus url } } }`,
        { id: node.id }, step
      )
      if (d.node) node = d.node
    }
    const url = node?.image?.url || node?.url
    if (!node || !url) throw new ConnectorError('Le fichier est toujours en cours de traitement chez Shopify : relancez la publication dans un instant.', step)
    return { id: node.id, url }
  }

  /** Shopify n'a que des tags (texte libre) sur les articles : catégories et tags deviennent des tags. */
  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    return { id: term.name }
  }

  private seoMetafields(out: OutgoingContent) {
    const m: { namespace: string; key: string; type: string; value: string }[] = []
    if (out.seo.title) m.push({ namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: out.seo.title })
    if (out.seo.description) m.push({ namespace: 'global', key: 'description_tag', type: 'multi_line_text_field', value: out.seo.description })
    return m
  }

  private visibility(opts: PushOptions): { isPublished: boolean; publishDate?: string } {
    if (opts.status === 'published') return { isPublished: true }
    if (opts.status === 'scheduled') {
      if (!opts.publishAt) throw new ConnectorError('Date de publication manquante pour la programmation.', 'Envoi du contenu')
      return { isPublished: true, publishDate: new Date(opts.publishAt).toISOString() }
    }
    return { isPublished: false }
  }

  /** Corps de la requête (exposé pour les tests). */
  buildInput(out: OutgoingContent, opts: PushOptions, blogId?: string): Record<string, unknown> {
    const c = out.content
    const base: Record<string, unknown> = { title: c.title, handle: c.slug, body: out.html, ...this.visibility(opts) }
    const metafields = this.seoMetafields(out)
    if (metafields.length) base.metafields = metafields
    if (c.type !== 'article') return base
    const tags = [...new Set([...out.remoteCategoryIds, ...out.remoteTagIds])]
    return {
      ...base,
      ...(blogId ? { blogId } : {}),
      summary: c.excerpt || undefined,
      tags,
      author: { name: this.s.authorName || 'Rédaction' },
      ...(out.remoteCoverUrl ? { image: { url: out.remoteCoverUrl, altText: out.seo.title } } : {})
    }
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    const t = this.ensureType(out.content.type)
    const existing = out.content.remote?.id
    const step = 'Envoi du contenu'
    if (t === 'article') {
      const blog = existing ? undefined : await this.blog()
      const input = this.buildInput(out, opts, blog?.id)
      const d = existing
        ? await this.gql<{ articleUpdate: { article: ShopifyArticle } }>(`mutation($id: ID!, $article: ArticleUpdateInput!) { articleUpdate(id: $id, article: $article) { article { ${ARTICLE_FIELDS} } userErrors { field message } } }`, { id: existing, article: input }, step)
        : await this.gql<{ articleCreate: { article: ShopifyArticle } }>(`mutation($article: ArticleCreateInput!) { articleCreate(article: $article) { article { ${ARTICLE_FIELDS} } userErrors { field message } } }`, { article: input }, step)
      const a = 'articleUpdate' in d ? d.articleUpdate.article : d.articleCreate.article
      return { id: a.id, url: this.articleUrl(a), modifiedAt: a.updatedAt }
    }
    const input = this.buildInput(out, opts)
    const d = existing
      ? await this.gql<{ pageUpdate: { page: ShopifyPage } }>(`mutation($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { page { ${PAGE_FIELDS} } userErrors { field message } } }`, { id: existing, page: input }, step)
      : await this.gql<{ pageCreate: { page: ShopifyPage } }>(`mutation($page: PageCreateInput!) { pageCreate(page: $page) { page { ${PAGE_FIELDS} } userErrors { field message } } }`, { page: input }, step)
    const p = 'pageUpdate' in d ? d.pageUpdate.page : d.pageCreate.page
    return { id: p.id, url: this.pageUrl(p), modifiedAt: p.updatedAt }
  }

  async previewUrl(_content: Content): Promise<string | undefined> {
    return undefined
  }

  async remoteModifiedAt(type: ContentType, id: string): Promise<string | undefined> {
    const t = this.ensureType(type)
    const d = await this.gql<Record<string, { updatedAt?: string } | null>>(`query($id: ID!) { ${t}(id: $id) { updatedAt } }`, { id }, 'Vérification des modifications')
    return d[t]?.updatedAt
  }

  async unpublish(type: ContentType, id: string): Promise<void> {
    const t = this.ensureType(type)
    const m = t === 'article'
      ? 'mutation($id: ID!) { articleUpdate(id: $id, article: { isPublished: false }) { article { id } userErrors { field message } } }'
      : 'mutation($id: ID!) { pageUpdate(id: $id, page: { isPublished: false }) { page { id } userErrors { field message } } }'
    await this.gql(m, { id }, 'Dépublication')
  }

  async delete(type: ContentType, id: string): Promise<void> {
    const t = this.ensureType(type)
    const m = t === 'article'
      ? 'mutation($id: ID!) { articleDelete(id: $id) { deletedArticleId userErrors { field message } } }'
      : 'mutation($id: ID!) { pageDelete(id: $id) { deletedPageId userErrors { field message } } }'
    await this.gql(m, { id }, 'Suppression')
  }
}
