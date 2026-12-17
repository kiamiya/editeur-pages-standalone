import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { WordPressConnector } from '../src/main/connectors/wordpress'
import { RestConnector, type RestSettings } from '../src/main/connectors/rest'
import { StaticConnector } from '../src/main/connectors/static'
import { ProjectStore } from '../src/main/project/store'
import { MediaLibrary } from '../src/main/media/library'
import { Publisher } from '../src/main/publish'
import type { OutgoingContent } from '../src/main/connectors/types'
import { article, fakeFetch, makePng, tempDir } from './helpers'

const out = (patch: Partial<OutgoingContent> = {}): OutgoingContent => ({
  content: article({ excerpt: 'Chapô' }), html: '<p>Bonjour</p>', blocksJson: [], output: 'html',
  remoteCategoryIds: ['5'], remoteTagIds: ['7'], seo: { title: 'T', description: 'D' }, ...patch
})

describe('connecteur WordPress', () => {
  it('s’authentifie par mot de passe d’application et programme avec status future', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/wp/v2/users/me?context=edit')) return { json: { name: 'Kia' } }
      if (c.url.endsWith('/wp/v2/posts') && c.method === 'POST')
        return { json: { id: 12, link: 'https://site.fr/?p=12', status: 'future', modified_gmt: '2026-12-17T10:00:00', date_gmt: '2026-12-20T20:00:00', title: { rendered: '' }, content: { rendered: '' } } }
    })
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr/', username: 'kia' }, 'abcd efgh ijkl', { fetch: fn })
    expect((await wp.connect()).account).toBe('Kia')
    expect(calls[0].headers.Authorization).toBe('Basic ' + Buffer.from('kia:abcdefghijkl').toString('base64'))
    const ref = await wp.push(out(), { status: 'scheduled', publishAt: '2026-12-20T20:00:00.000Z' })
    const body = calls[1].body as Record<string, unknown>
    expect(body).toMatchObject({ status: 'future', date_gmt: '2026-12-20T20:00:00', categories: [5], tags: [7], excerpt: 'Chapô', content: '<p>Bonjour</p>' })
    expect(ref).toMatchObject({ id: '12', modifiedAt: '2026-12-17T10:00:00.000Z' })
  })

  it('refuse le HTTP non chiffré et traduit les erreurs 401', async () => {
    const { fn } = fakeFetch(() => ({ status: 401, json: { message: 'Désolé, vous n’avez pas l’autorisation.' } }))
    await expect(new WordPressConnector({ baseUrl: 'http://site.fr', username: 'k' }, 'p', { fetch: fn }).connect()).rejects.toThrow('HTTPS')
    await expect(new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k' }, 'p', { fetch: fn }).connect()).rejects.toThrow(/Erreur 401.*mot de passe d’application/)
  })

  it('liste les contenus sur plusieurs pages et réutilise une catégorie existante', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.includes('/posts?') && c.url.includes('page=1&')) return { json: [{ id: 1, link: 'l1', status: 'publish', title: { raw: 'Un &amp; deux', rendered: '' }, modified_gmt: '2026-01-01T00:00:00', date_gmt: '2026-01-01T00:00:00' }], headers: { 'x-wp-totalpages': '2' } }
      if (c.url.includes('/posts?') && c.url.includes('page=2&')) return { json: [{ id: 2, link: 'l2', status: 'draft', title: { rendered: 'Deux' }, modified_gmt: '2026-01-02T00:00:00', date_gmt: '2026-01-02T00:00:00' }], headers: { 'x-wp-totalpages': '2' } }
      if (c.url.includes('/categories?slug=actus')) return { json: [{ id: 9, link: 'c' }] }
    })
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k' }, 'p', { fetch: fn })
    const items = await wp.listRemote('article')
    expect(items.map((i) => [i.id, i.title, i.status])).toEqual([['1', 'Un & deux', 'published'], ['2', 'Deux', 'draft']])
    expect((await wp.upsertTaxonomy({ id: 't', kind: 'category', name: 'Actus', slug: 'actus' })).id).toBe('9')
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })
})

describe('connecteur REST générique', () => {
  const settings: RestSettings = {
    baseUrl: 'https://api.site.fr',
    auth: { type: 'header', headerName: 'X-Cle' },
    routes: { article: { list: 'GET /articles', get: 'GET /articles/{id}', create: 'POST /articles', update: 'PUT /articles/{id}' } },
    fieldMap: { title: 'attributes.nom', html: 'attributes.contenu', blocks: 'attributes.blocs', status: 'attributes.etat', categories: 'attributes.rubriques', seoDescription: 'meta.description' },
    statusMap: { draft: 'brouillon', published: 'en_ligne' },
    response: { itemPath: 'data', listPath: 'data', id: 'id', url: 'links.self', modifiedAt: 'attributes.maj', title: 'attributes.nom', status: 'attributes.etat' },
    remoteDrafts: true, scheduling: false
  }

  it('applique la correspondance des champs et des statuts', async () => {
    const { fn, calls } = fakeFetch((c) => (c.method === 'PUT' ? { json: { data: { id: 3, links: { self: 'https://site.fr/a/3' }, attributes: { maj: 'm2' } } } } : undefined))
    const r = new RestConnector(settings, 'secret', { fetch: fn })
    const ref = await r.push(out({ content: article({ remote: { id: '3' } }) }), { status: 'published' })
    expect(calls[0].url).toBe('https://api.site.fr/articles/3')
    expect(calls[0].headers['X-Cle']).toBe('secret')
    expect(calls[0].body).toEqual({ attributes: { nom: 'Bonjour', contenu: '<p>Bonjour</p>', etat: 'en_ligne', rubriques: ['5'] }, meta: { description: 'D' } })
    expect(ref).toEqual({ id: '3', url: 'https://site.fr/a/3', modifiedAt: 'm2' })
  })

  it('envoie les blocs JSON quand ce format est choisi', async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { data: { id: 1 } } }))
    await new RestConnector(settings, 's', { fetch: fn }).push(out({ output: 'blocks', blocksJson: [{ type: 'heading' }] }), { status: 'draft' })
    expect(calls[0].body).toMatchObject({ attributes: { blocs: [{ type: 'heading' }], etat: 'brouillon' } })
    expect((calls[0].body as { attributes: Record<string, unknown> }).attributes.contenu).toBeUndefined()
  })

  it('lit la liste et retrouve les statuts', async () => {
    const { fn } = fakeFetch(() => ({ json: { data: [{ id: 1, attributes: { nom: 'A', etat: 'en_ligne', maj: 'x' } }] } }))
    const items = await new RestConnector(settings, 's', { fetch: fn }).listRemote('article')
    expect(items[0]).toMatchObject({ id: '1', title: 'A', status: 'published', modifiedAt: 'x' })
  })
})

describe('export statique', () => {
  it('écrit la page, le manifeste et retire l’ancien fichier si l’adresse change', async () => {
    const dir = await tempDir()
    const { fn } = fakeFetch(() => undefined)
    const st = new StaticConnector({ outDir: dir, publicBaseUrl: 'https://site.fr' }, undefined, { fetch: fn }, async (o) => `<html>${o.html}</html>`)
    const ref = await st.push(out(), { status: 'published' })
    expect(ref.url).toBe('https://site.fr/actualites/bonjour/')
    expect(await readFile(join(dir, 'actualites/bonjour/index.html'), 'utf8')).toBe('<html><p>Bonjour</p></html>')
    await st.push(out({ content: article({ slug: 'nouveau', remote: ref }) }), { status: 'published' })
    await expect(readFile(join(dir, 'actualites/bonjour/index.html'))).rejects.toThrow()
    expect((await st.listRemote('article')).map((i) => i.url)).toEqual(['https://site.fr/actualites/nouveau/'])
    await expect(st.push(out(), { status: 'draft' })).rejects.toThrow('brouillons')
  })
})

describe('publication de bout en bout', () => {
  async function setup() {
    const dir = await tempDir()
    const store = await ProjectStore.create(join(dir, 'p'), 'Test')
    const lib = new MediaLibrary(store)
    const m = await lib.import(await makePng(join(dir, 'photo.png'), 1600, 900), { alt: 'Photo de groupe' })
    await store.saveTaxonomy({ id: 'cat', kind: 'category', name: 'Actus', slug: 'actus' })
    await store.saveContent(article({ categoryIds: ['cat'], coverMediaId: m.id, blocks: [{ id: 'b1', type: 'image', props: { mediaId: m.id, format: 'vignette' } }, { id: 'b2', type: 'richtext', props: { html: '<p>Texte</p>' } }] }))
    let mediaId = 100
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/wp/v2/media') && c.method === 'POST') return { json: { id: ++mediaId, source_url: `https://site.fr/up/${mediaId}.jpg`, modified_gmt: 'x' } }
      if (/\/wp\/v2\/media\/\d+$/.test(c.url)) return { json: {} }
      if (c.url.includes('/categories?slug=actus')) return { json: [] }
      if (c.url.endsWith('/wp/v2/categories')) return { json: { id: 9, link: 'c' } }
      if (c.url.endsWith('/wp/v2/posts') || c.url.endsWith('/wp/v2/posts/55')) return { json: { id: 55, link: 'https://site.fr/bonjour', modified_gmt: '2026-12-17T10:00:00', date_gmt: '2026-12-17T10:00:00', status: 'publish', title: { rendered: '' }, content: { rendered: '' } } }
      if (c.url.includes('/posts/55?context=edit&_fields=modified_gmt')) return { json: { modified_gmt: remoteModified } }
    })
    let remoteModified = '2026-12-17T10:00:00'
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k' }, 'p', { fetch: fn })
    const site = { id: 's', name: 'WP', baseUrl: 'https://site.fr', connector: 'wordpress' as const, output: 'html' as const, settings: {} }
    return { store, lib, pub: new Publisher(store, lib, site, wp), calls, setRemote: (v: string) => (remoteModified = v) }
  }

  it('envoie médias puis catégorie puis contenu, et ne renvoie pas une image déjà en ligne', async () => {
    const { pub, calls, store } = await setup()
    const r = await pub.publish({ contentId: 'c_test1', status: 'published' })
    expect(r.kind).toBe('published')
    const order = calls.filter((c) => c.method === 'POST').map((c) => c.url.replace('https://site.fr/wp-json/wp/v2', ''))
    expect(order).toEqual(['/media', '/media/101', '/media', '/media/102', '/categories', '/posts'])
    const post = calls.find((c) => c.url.endsWith('/posts'))!.body as Record<string, unknown>
    expect(post.content).toContain('src="https://site.fr/up/101.jpg"')
    expect(post.content).toContain('width="400" height="300"')
    expect(post).toMatchObject({ featured_media: 102, categories: [9], status: 'publish' })
    const saved = await store.getContent('c_test1')
    expect(saved.status).toBe('published')
    expect(saved.remote?.id).toBe('55')
    expect((await store.listVersions('c_test1'))[0].published).toBe(true)

    calls.length = 0
    await pub.publish({ contentId: 'c_test1', status: 'published' })
    expect(calls.filter((c) => c.url.includes('/media'))).toHaveLength(0)
    expect(calls.filter((c) => c.url.includes('/categories'))).toHaveLength(0)
  })

  it('détecte un conflit si le site a été modifié depuis', async () => {
    const { pub, setRemote } = await setup()
    await pub.publish({ contentId: 'c_test1', status: 'published' })
    setRemote('2026-12-17T11:30:00')
    const r = await pub.publish({ contentId: 'c_test1', status: 'published' })
    expect(r.kind).toBe('conflict')
    expect((await pub.publish({ contentId: 'c_test1', status: 'published', force: true })).kind).toBe('published')
  })

  it('bloque la publication sans texte alternatif', async () => {
    const { pub, lib, calls } = await setup()
    const m = (await lib.list())[0]
    await lib.update(m.id, { alt: '' })
    const r = await pub.publish({ contentId: 'c_test1', status: 'published' })
    expect(r.kind).toBe('invalid')
    expect(calls).toHaveLength(0)
  })
})
