import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { ShopifyConnector } from '../src/main/connectors/shopify'
import { WixConnector, splitHtml } from '../src/main/connectors/wix'
import { WebflowConnector, type WebflowSettings } from '../src/main/connectors/webflow'
import { createConnector } from '../src/main/connectors'
import type { MediaUpload, OutgoingContent } from '../src/main/connectors/types'
import type { Page, SiteConfig } from '../src/shared/model'
import { article, fakeFetch, tempDir } from './helpers'

const out = (patch: Partial<OutgoingContent> = {}): OutgoingContent => ({
  content: article({ excerpt: 'Chapô' }), html: '<p>Bonjour</p>', blocksJson: [], output: 'html',
  remoteCategoryIds: ['Actus'], remoteTagIds: ['Été', 'Actus'], seo: { title: 'Titre SEO', description: 'Description SEO' }, ...patch
})
const page = (patch: Partial<Page> = {}): Page => {
  const now = new Date().toISOString()
  return { id: 'c_p', type: 'page', title: 'Contact', slug: 'contact', locale: 'fr', translations: {}, status: 'draft', seo: {}, createdAt: now, updatedAt: now, blocks: [], ...patch }
}
async function mediaFile(content = 'PNGDATA'): Promise<MediaUpload> {
  const dir = await tempDir()
  const path = join(dir, 'photo.png')
  await writeFile(path, content)
  return { localId: 'm1', path, fileName: 'photo.png', mime: 'image/png', alt: 'Une photo', sha256: 'h' }
}
type Gql = { query: string; variables: Record<string, unknown> }
const gqlBody = (b: unknown) => b as Gql

describe('connecteur Shopify', () => {
  const base = 'https://boutique.myshopify.com'

  it('obtient un jeton par identifiants client puis crée un article avec tags, SEO et blog par défaut', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/admin/oauth/access_token')) return { json: { access_token: 'tok-24h', expires_in: 86399, scope: 'write_content' } }
      const q = gqlBody(c.body).query
      if (q.includes('blogs(first: 1)')) return { json: { data: { blogs: { nodes: [{ id: 'gid://shopify/Blog/1', handle: 'news' }] } } } }
      if (q.includes('articleCreate'))
        return { json: { data: { articleCreate: { article: { id: 'gid://shopify/Article/9', title: 'Bonjour', handle: 'bonjour', isPublished: true, updatedAt: '2026-12-17T10:00:00Z', blog: { handle: 'news' } }, userErrors: [] } } } }
    })
    const sh = new ShopifyConnector({ baseUrl: base + '/', authMode: 'clientCredentials', clientId: 'cid', publicUrl: 'https://www.boutique.fr' }, 'csecret', { fetch: fn })
    const ref = await sh.push(out(), { status: 'scheduled', publishAt: '2026-12-24T09:00:00.000Z' })
    expect(calls[0].body).toBe('grant_type=client_credentials&client_id=cid&client_secret=csecret')
    expect(calls[1].url).toBe(`${base}/admin/api/2026-10/graphql.json`)
    expect(calls[1].headers['X-Shopify-Access-Token']).toBe('tok-24h')
    const input = gqlBody(calls[2].body).variables.article as Record<string, unknown>
    expect(input).toMatchObject({
      blogId: 'gid://shopify/Blog/1', title: 'Bonjour', handle: 'bonjour', body: '<p>Bonjour</p>', summary: 'Chapô',
      isPublished: true, publishDate: '2026-12-24T09:00:00.000Z', tags: ['Actus', 'Été'], author: { name: 'Rédaction' }
    })
    expect(input.metafields).toEqual([
      { namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: 'Titre SEO' },
      { namespace: 'global', key: 'description_tag', type: 'multi_line_text_field', value: 'Description SEO' }
    ])
    expect(ref).toEqual({ id: 'gid://shopify/Article/9', url: 'https://www.boutique.fr/blogs/news/bonjour', modifiedAt: '2026-12-17T10:00:00Z' })
    // le jeton est réutilisé
    await sh.connect().catch(() => undefined)
    expect(calls.filter((c) => c.url.endsWith('/access_token'))).toHaveLength(1)
  })

  it('met à jour une page existante en brouillon avec le jeton d’une application personnalisée', async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { data: { pageUpdate: { page: { id: 'gid://shopify/Page/3', title: 'Contact', handle: 'contact', isPublished: false, updatedAt: 'u' }, userErrors: [] } } } }))
    const sh = new ShopifyConnector({ baseUrl: base, authMode: 'token' }, 'shpat_x', { fetch: fn })
    const ref = await sh.push(out({ content: page({ remote: { id: 'gid://shopify/Page/3' } }) }), { status: 'draft' })
    expect(calls[0].headers['X-Shopify-Access-Token']).toBe('shpat_x')
    const v = gqlBody(calls[0].body).variables
    expect(v.id).toBe('gid://shopify/Page/3')
    expect(v.page).toMatchObject({ title: 'Contact', handle: 'contact', isPublished: false })
    expect((v.page as Record<string, unknown>).tags).toBeUndefined()
    expect(ref.url).toBe(`${base}/pages/contact`)
  })

  it('traduit les userErrors et refuse les événements', async () => {
    const { fn } = fakeFetch(() => ({ json: { data: { pageCreate: { page: null, userErrors: [{ field: ['page', 'handle'], message: 'Handle has already been taken' }] } } } }))
    const sh = new ShopifyConnector({ baseUrl: base }, 'shpat_x', { fetch: fn })
    await expect(sh.push(out({ content: page() }), { status: 'published' })).rejects.toThrow(/Shopify refuse l’envoi : page\.handle : Handle has already been taken/)
    await expect(sh.listRemote('event')).rejects.toThrow(/événement/)
    expect(sh.describe().contentTypes).toEqual(['article', 'page'])
  })

  it('liste les articles sur plusieurs pages et déduit le statut', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString()
    const { fn, calls } = fakeFetch((c) => {
      const after = gqlBody(c.body).variables.after
      if (!after) return { json: { data: { articles: { nodes: [{ id: 'a1', title: 'Un', handle: 'un', isPublished: true, publishedAt: '2026-01-01T00:00:00Z', blog: { handle: 'news' } }], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } } }
      return { json: { data: { articles: { nodes: [{ id: 'a2', title: 'Deux', handle: 'deux', isPublished: true, publishedAt: future }, { id: 'a3', title: 'Trois', handle: 'trois', isPublished: false }], pageInfo: { hasNextPage: false, endCursor: null } } } } }
    })
    const items = await new ShopifyConnector({ baseUrl: base }, 't', { fetch: fn }).listRemote('article')
    expect(items.map((i) => [i.id, i.status])).toEqual([['a1', 'published'], ['a2', 'scheduled'], ['a3', 'draft']])
    expect(items[0].url).toBe(`${base}/blogs/news/un`)
    expect(gqlBody(calls[1].body).variables.after).toBe('c1')
  })

  it('envoie un média en trois temps et attend l’URL publique', async () => {
    let polls = 0
    const { fn, calls } = fakeFetch((c) => {
      if (c.url === 'https://shopify-staged-uploads.storage.googleapis.com/') return { status: 201 }
      const q = gqlBody(c.body).query
      if (q.includes('stagedUploadsCreate'))
        return { json: { data: { stagedUploadsCreate: { stagedTargets: [{ url: 'https://shopify-staged-uploads.storage.googleapis.com/', resourceUrl: 'https://res/1', parameters: [{ name: 'key', value: 'k1' }] }], userErrors: [] } } } }
      if (q.includes('fileCreate')) return { json: { data: { fileCreate: { files: [{ id: 'gid://shopify/MediaImage/5', fileStatus: 'UPLOADED', image: null }], userErrors: [] } } } }
      if (q.includes('node(id')) {
        polls++
        return { json: { data: { node: { id: 'gid://shopify/MediaImage/5', fileStatus: polls > 1 ? 'READY' : 'PROCESSING', image: polls > 1 ? { url: 'https://cdn.shopify.com/p.png' } : null } } } }
      }
    })
    const ref = await new ShopifyConnector({ baseUrl: base }, 't', { fetch: fn }, 0).uploadMedia(await mediaFile())
    expect(ref).toEqual({ id: 'gid://shopify/MediaImage/5', url: 'https://cdn.shopify.com/p.png' })
    const form = calls[1].body as FormData
    expect(form.get('key')).toBe('k1')
    expect((form.get('file') as File).name).toBe('photo.png')
    expect(gqlBody(calls[2].body).variables.files).toEqual([{ originalSource: 'https://res/1', alt: 'Une photo', contentType: 'IMAGE', filename: 'photo.png' }])
    expect(polls).toBe(2)
  })
})

describe('connecteur Wix', () => {
  const settings = { baseUrl: 'https://www.site.fr', siteId: 'site-guid', memberId: 'member-guid' }
  const ricos = (html: string) => ({ document: { nodes: [{ type: 'PARAGRAPH', id: '', nodes: [{ type: 'TEXT', textData: { text: html } }] }] } })

  it('convertit le HTML en Ricos et publie un nouvel article avec la clé d’API et l’identifiant du site', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/ricos/v1/ricos-document/convert/to-ricos')) return { json: ricos((c.body as { html: string }).html) }
      if (c.url.endsWith('/blog/v3/draft-posts') && c.method === 'POST')
        return { json: { draftPost: { id: 'p1', status: 'PUBLISHED', editedDate: '2026-12-17T11:00:00Z', url: { base: 'https://www.site.fr/', path: '/post/bonjour' } } } }
    })
    const wix = new WixConnector(settings, 'IST.cle', { fetch: fn })
    const ref = await wix.push(out({ remoteCategoryIds: ['cat1'], remoteTagIds: ['tag1'], remoteCoverId: 'img~mv2.png' }), { status: 'published' })
    expect(calls[0].headers).toMatchObject({ Authorization: 'IST.cle', 'wix-site-id': 'site-guid' })
    expect((calls[0].body as { options: { plugins: string[] } }).options.plugins).toContain('IMAGE')
    const body = calls[1].body as { draftPost: Record<string, unknown>; publish: boolean; fieldsets: string[] }
    expect(body.publish).toBe(true)
    expect(body.fieldsets).toEqual(['URL'])
    expect(body.draftPost).toMatchObject({
      title: 'Bonjour', memberId: 'member-guid', excerpt: 'Chapô', seoSlug: 'bonjour', language: 'fr', categoryIds: ['cat1'], tagIds: ['tag1'],
      media: { wixMedia: { image: { id: 'img~mv2.png' } }, displayed: true, custom: true }
    })
    expect((body.draftPost.richContent as { nodes: unknown[] }).nodes).toHaveLength(1)
    expect((body.draftPost.seoData as { tags: unknown[] }).tags).toEqual([
      { type: 'title', children: 'Titre SEO', custom: false, disabled: false },
      { type: 'meta', props: { name: 'description', content: 'Description SEO' }, custom: false, disabled: false }
    ])
    expect(ref).toEqual({ id: 'p1', url: 'https://www.site.fr/post/bonjour', modifiedAt: '2026-12-17T11:00:00Z' })
  })

  it('programme un nouvel article puis met à jour un article existant avec l’action adaptée', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.includes('/convert/to-ricos')) return { json: ricos('x') }
      return { json: { draftPost: { id: 'p2', editedDate: 'e' } } }
    })
    const wix = new WixConnector(settings, 'k', { fetch: fn })
    await wix.push(out(), { status: 'scheduled', publishAt: '2026-12-24T09:00:00.000Z' })
    expect(calls[1].body).toMatchObject({ publish: false })
    expect(calls[2]).toMatchObject({ method: 'PATCH', url: 'https://www.wixapis.com/blog/v3/draft-posts/p2', body: { action: 'UPDATE_SCHEDULE', scheduledPublishDate: '2026-12-24T09:00:00.000Z' } })
    calls.length = 0
    await wix.push(out({ content: article({ remote: { id: 'p2' } }) }), { status: 'published' })
    expect(calls[1]).toMatchObject({ method: 'PATCH', body: { action: 'UPDATE_PUBLISH', draftPost: { id: 'p2', title: 'Bonjour' } } })
  })

  it('découpe le HTML long entre éléments de premier niveau pour la conversion Ricos', () => {
    const p = (n: number) => `<p>${'a'.repeat(n)}</p>`
    const html = p(4000) + '<ul><li>' + 'b'.repeat(3000) + '</li><li><img src="x.png"><br/>c</li></ul>' + p(4000) + '<hr>' + p(100)
    const parts = splitHtml(html, 10_000)
    expect(parts.join('')).toBe(html)
    expect(parts.every((x) => x.length <= 10_000)).toBe(true)
    expect(parts.length).toBe(2)
    expect(parts[1].startsWith('<p>')).toBe(true)
    expect(() => splitHtml(p(12_000), 10_000)).toThrow(/Scindez-le/)
  })

  it('crée une catégorie absente, réutilise les tags et refuse les pages', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/blog/v3/categories/slugs/actus')) return { status: 404, json: { message: 'not found' } }
      if (c.url.endsWith('/blog/v3/categories')) return { json: { category: { id: 'cat-new' } } }
      if (c.url.endsWith('/blog/v3/tags')) return { json: { tag: { id: 'tag-ete' } } }
    })
    const wix = new WixConnector(settings, 'k', { fetch: fn })
    expect((await wix.upsertTaxonomy({ id: 't1', kind: 'category', name: 'Actus', slug: 'actus' })).id).toBe('cat-new')
    expect(calls[1].body).toEqual({ category: { label: 'Actus', slug: 'actus' } })
    expect((await wix.upsertTaxonomy({ id: 't2', kind: 'tag', name: 'Été', slug: 'ete' })).id).toBe('tag-ete')
    expect(calls[2].body).toEqual({ label: 'Été', slug: 'ete' })
    await expect(wix.push(out({ content: page() }), { status: 'draft' })).rejects.toThrow(/seuls les articles de blog/)
  })

  it('envoie un média par URL signée et explique un refus d’accès', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/generate-upload-url')) return { json: { uploadUrl: 'https://upload.wixmp.com/upload/abc?token=t' } }
      if (c.url.startsWith('https://upload.wixmp.com/')) return { json: { file: { id: 'f~mv2.png', url: 'https://static.wixstatic.com/media/f~mv2.png' } } }
      return { status: 403, json: { message: 'forbidden' } }
    })
    const wix = new WixConnector(settings, 'k', { fetch: fn })
    expect(await wix.uploadMedia(await mediaFile())).toEqual({ id: 'f~mv2.png', url: 'https://static.wixstatic.com/media/f~mv2.png' })
    expect(calls[0].body).toEqual({ mimeType: 'image/png', fileName: 'photo.png' })
    expect(calls[1]).toMatchObject({ method: 'PUT', url: 'https://upload.wixmp.com/upload/abc?token=t&filename=photo.png', headers: { 'Content-Type': 'image/png' } })
    expect(calls[1].headers.Authorization).toBeUndefined()
    await expect(wix.connect()).rejects.toThrow(/Wix refuse l’accès \(403\).*clé d’API/)
  })
})

describe('connecteur Webflow', () => {
  const settings: WebflowSettings = {
    baseUrl: 'https://www.site.fr', siteId: 'site1',
    collections: { article: { id: 'colA', urlPrefix: 'blog', fields: { categories: 'categories', seoDescription: 'meta-description' } }, event: { id: 'colE', urlPrefix: 'agenda', fields: { body: 'description', startAt: 'debut', location: 'lieu' } } },
    categoriesCollectionId: 'colCat'
  }

  it('crée l’élément avec les champs du modèle de blog puis le met en ligne', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/collections/colA/items') && c.method === 'POST') return { json: { id: 'it1', isDraft: false, fieldData: { name: 'Bonjour', slug: 'bonjour' }, lastUpdated: 'u1' } }
      if (c.url.endsWith('/collections/colA/items/publish')) return { status: 202, json: { publishedItemIds: ['it1'] } }
      if (c.url.endsWith('/collections/colA/items/it1')) return { json: { id: 'it1', isDraft: false, lastPublished: 'p', lastUpdated: 'u2', fieldData: { name: 'Bonjour', slug: 'bonjour' } } }
    })
    const wf = new WebflowConnector(settings, 'wf-token', { fetch: fn })
    const ref = await wf.push(out({ remoteCategoryIds: ['refCat1'], remoteTagIds: [], remoteCoverId: 'asset1', remoteCoverUrl: 'https://cdn/a.png' }), { status: 'published' })
    expect(calls[0].headers.Authorization).toBe('Bearer wf-token')
    expect(calls[0].body).toEqual({
      isDraft: false, isArchived: false,
      fieldData: {
        name: 'Bonjour', slug: 'bonjour', 'post-body': '<p>Bonjour</p>', 'post-summary': 'Chapô', 'meta-description': 'Description SEO',
        'main-image': { fileId: 'asset1', url: 'https://cdn/a.png', alt: 'Titre SEO' }, categories: ['refCat1']
      }
    })
    expect(calls[1].body).toEqual({ itemIds: ['it1'] })
    expect(ref).toEqual({ id: 'it1', url: 'https://www.site.fr/blog/bonjour', modifiedAt: 'u2' })
  })

  it('met à jour un événement en brouillon sans le mettre en ligne', async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { id: 'ev1', isDraft: true, fieldData: { slug: 'concert' }, lastUpdated: 'u' } }))
    const now = new Date().toISOString()
    const ev = { id: 'c_ev', type: 'event' as const, title: 'Concert', slug: 'concert', locale: 'fr', translations: {}, status: 'draft' as const, seo: {}, createdAt: now, updatedAt: now, startAt: '2026-12-20T19:30:00.000Z', endAt: '2026-12-20T22:00:00.000Z', allDay: false, location: 'Salle', categoryIds: [], blocks: [], remote: { id: 'ev1' } }
    await new WebflowConnector(settings, 't', { fetch: fn }).push(out({ content: ev, remoteCategoryIds: [], remoteTagIds: [] }), { status: 'draft' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: 'PATCH', url: 'https://api.webflow.com/v2/collections/colE/items/ev1' })
    expect(calls[0].body).toEqual({ isDraft: true, isArchived: false, fieldData: { name: 'Concert', slug: 'concert', description: '<p>Bonjour</p>', debut: '2026-12-20T19:30:00.000Z', lieu: 'Salle' } })
  })

  it('n’annonce que les types dont la collection est déclarée, et ne programme pas', () => {
    const caps = new WebflowConnector(settings, 't', { fetch }).describe()
    expect(caps.contentTypes).toEqual(['article', 'event'])
    expect(caps.scheduling).toBe(false)
  })

  it('retrouve ou crée la catégorie dans sa collection de référence', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.includes('/collections/colCat/items?slug=actus')) return { json: { items: [] } }
      if (c.url.endsWith('/collections/colCat/items') && c.method === 'POST') return { json: { id: 'cat9', fieldData: { name: 'Actus', slug: 'actus' } } }
      if (c.url.endsWith('/collections/colCat/items/publish')) return { status: 202, json: {} }
    })
    const wf = new WebflowConnector(settings, 't', { fetch: fn })
    expect((await wf.upsertTaxonomy({ id: 't1', kind: 'category', name: 'Actus', slug: 'actus' })).id).toBe('cat9')
    expect(calls[1].body).toEqual({ isDraft: false, isArchived: false, fieldData: { name: 'Actus', slug: 'actus' } })
    // sans collection de tags : le libellé sert de référence
    expect((await wf.upsertTaxonomy({ id: 't2', kind: 'tag', name: 'Été', slug: 'ete' })).id).toBe('Été')
  })

  it('envoie une ressource avec son empreinte MD5 puis le fichier vers S3', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/sites/site1/assets')) return { json: { id: 'as1', uploadUrl: 'https://webflow-prod-assets.s3.amazonaws.com/', uploadDetails: { key: 'k/photo.png', Policy: 'p', 'content-type': 'image/png' }, hostedUrl: 'https://cdn.prod.website-files.com/site1/photo.png' } }
      if (c.url.startsWith('https://webflow-prod-assets.s3.amazonaws.com/')) return { status: 201 }
    })
    const file = await mediaFile('contenu')
    const ref = await new WebflowConnector(settings, 't', { fetch: fn }).uploadMedia(file)
    expect(calls[0].body).toEqual({ fileName: 'photo.png', fileHash: createHash('md5').update('contenu').digest('hex'), size: 7 })
    const form = calls[1].body as FormData
    expect(form.get('key')).toBe('k/photo.png')
    expect([...form.keys()].pop()).toBe('file')
    expect(ref).toEqual({ id: 'as1', url: 'https://cdn.prod.website-files.com/site1/photo.png' })
  })

  it('liste les éléments avec leur statut', async () => {
    const { fn } = fakeFetch(() => ({
      json: { items: [
        { id: '1', isDraft: false, lastPublished: 'x', fieldData: { name: 'En ligne', slug: 'a' } },
        { id: '2', isDraft: true, fieldData: { name: 'Brouillon', slug: 'b' } },
        { id: '3', isArchived: true, fieldData: { name: 'Archivé', slug: 'c' } }
      ], pagination: { total: 3 } }
    }))
    const items = await new WebflowConnector(settings, 't', { fetch: fn }).listRemote('article')
    expect(items.map((i) => [i.title, i.status, i.url])).toEqual([['En ligne', 'published', 'https://www.site.fr/blog/a'], ['Brouillon', 'draft', 'https://www.site.fr/blog/b'], ['Archivé', 'archived', 'https://www.site.fr/blog/c']])
  })
})

describe('branchement des connecteurs du lot 3', () => {
  const site = (patch: Partial<SiteConfig>): SiteConfig => ({ id: 's1', name: 'S', baseUrl: 'https://site.fr', connector: 'shopify', output: 'html', settings: {}, ...patch })
  const deps = { ctx: { fetch }, secret: 'x', wrap: async () => '' }
  it('crée le bon connecteur à partir des réglages du panneau', () => {
    expect(createConnector(site({ connector: 'shopify', settings: { authMode: 'token' } }), deps)).toBeInstanceOf(ShopifyConnector)
    expect(createConnector(site({ connector: 'wix', settings: { siteId: 'a', memberId: 'b' } }), deps)).toBeInstanceOf(WixConnector)
    const wf = createConnector(site({ connector: 'webflow', settings: { siteId: 'a', collections: { article: { id: 'c' } } } }), deps)
    expect(wf).toBeInstanceOf(WebflowConnector)
    expect(wf.describe().contentTypes).toEqual(['article'])
  })
})
