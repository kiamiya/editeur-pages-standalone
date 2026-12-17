import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import * as cheerio from 'cheerio'
import { BLOCK_DEFINITIONS, RUNTIME_JS, renderBlocks, validateContent, type RenderContext } from '../src/shared/blocks'
import { renderShare, shareUrl, SHARE_RUNTIME_JS } from '../src/shared/share'
import { buildFilters, NEWS_FILTER_JS, newsIndexJson, periodOf, renderNewsIndex, type NewsItem } from '../src/shared/newsIndex'
import { RestConnector, type RestSettings } from '../src/main/connectors/rest'
import { StaticConnector } from '../src/main/connectors/static'
import { WordPressConnector } from '../src/main/connectors/wordpress'
import { ProjectStore } from '../src/main/project/store'
import { MediaLibrary } from '../src/main/media/library'
import { Publisher } from '../src/main/publish'
import { buildNewsItems, writeStaticNewsIndex } from '../src/main/staticNews'
import type { OutgoingContent } from '../src/main/connectors/types'
import type { Block } from '../src/shared/model'
import { article, fakeFetch, tempDir } from './helpers'

const ctx: RenderContext = { resolveMedia: () => undefined }
const share = (networks: ('linkedin' | 'facebook' | 'x' | 'email')[] = ['linkedin', 'facebook', 'x', 'email']): Block => ({ id: 's', type: 'share', props: { networks } })

describe('partage social (B12)', () => {
  it('produit les liens de partage officiels, adresse et titre encodés', () => {
    const page = { url: 'https://site.fr/actualites/été-2027/', title: 'Été & co' }
    expect(shareUrl('linkedin', page)).toBe('https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fsite.fr%2Factualites%2F%C3%A9t%C3%A9-2027%2F')
    expect(shareUrl('facebook', page)).toBe('https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fsite.fr%2Factualites%2F%C3%A9t%C3%A9-2027%2F')
    expect(shareUrl('x', page)).toContain('https://x.com/intent/tweet?url=https%3A%2F%2Fsite.fr')
    expect(shareUrl('x', page)).toContain('&text=%C3%89t%C3%A9%20%26%20co')
    expect(shareUrl('email', page)).toBe('mailto:?subject=%C3%89t%C3%A9%20%26%20co&body=%C3%89t%C3%A9%20%26%20co%0Ahttps%3A%2F%2Fsite.fr%2Factualites%2F%C3%A9t%C3%A9-2027%2F')
  })

  it('rend un bloc accessible, sans script tiers, avec les seuls réseaux choisis', () => {
    const html = renderBlocks([share(['linkedin', 'email'])], { ...ctx, page: { url: 'https://site.fr/a/', title: 'A' } })
    const $ = cheerio.load(html)
    expect($('nav.ed-share').attr('aria-label')).toBe('Partager')
    expect($('nav.ed-share').attr('hidden')).toBeUndefined()
    expect($('a[data-share]').map((_, a) => $(a).attr('data-share')).get()).toEqual(['linkedin', 'email'])
    expect($('a[data-share="linkedin"]').attr('target')).toBe('_blank')
    expect($('a[data-share="linkedin"]').attr('rel')).toBe('noopener noreferrer')
    expect($('a[data-share="email"]').attr('target')).toBeUndefined()
    expect(html).not.toMatch(/<script|<iframe/)
  })

  it('masque le bloc tant que l’adresse publique est inconnue, le script la complète', () => {
    const html = renderShare({ networks: ['facebook'], label: 'Faites passer' }, { title: 'Titre "x"', url: 'actualites/a/' })
    const $ = cheerio.load(html)
    expect($('nav').is('[hidden]')).toBe(true)
    expect($('nav').attr('data-title')).toBe('Titre "x"')
    expect($('a').attr('href')).toBeUndefined()
    expect($('.ed-share__label').text()).toBe('Faites passer')
    expect(RUNTIME_JS).toContain(SHARE_RUNTIME_JS)
    expect(() => new Function(RUNTIME_JS)).not.toThrow()
  })

  it('est proposé dans le catalogue et signale un bloc sans réseau', () => {
    const def = BLOCK_DEFINITIONS.find((d) => d.type === 'share')!
    expect(def.needs).toContain('B12')
    expect(def.create().props).toEqual({ networks: ['linkedin', 'facebook', 'x', 'email'] })
    expect(renderBlocks([share([])], ctx)).toBe('')
    const issues = validateContent(article({ categoryIds: ['c'], blocks: [share([])] }), ctx)
    expect(issues).toEqual([{ level: 'warning', message: expect.stringContaining('aucun réseau'), blockId: 's' }])
  })

  it('renvoie le contenu une fois après la première publication pour compléter les liens', async () => {
    const dir = await tempDir()
    const store = await ProjectStore.create(join(dir, 'p'), 'Test')
    const lib = new MediaLibrary(store)
    await store.saveContent(article({ blocks: [{ id: 'b', type: 'richtext', props: { html: '<p>Texte</p>' } }, share(['linkedin'])] }))
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/wp/v2/posts') || c.url.endsWith('/wp/v2/posts/55'))
        return { json: { id: 55, link: 'https://site.fr/bonjour/', modified_gmt: '2026-12-17T10:00:00', date_gmt: '2026-12-17T10:00:00', status: 'publish' } }
      if (c.url.includes('/posts/55?context=edit')) return { json: { modified_gmt: '2026-12-17T10:00:00' } }
    })
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k' }, 'p', { fetch: fn })
    const pub = new Publisher(store, lib, { id: 's', name: 'WP', baseUrl: 'https://site.fr', connector: 'wordpress', output: 'html', settings: {} }, wp)
    const r = await pub.publish({ contentId: 'c_test1', status: 'published' })
    expect(r.kind).toBe('published')
    const posts = calls.filter((c) => c.method === 'POST').map((c) => c.url.replace('https://site.fr/wp-json/wp/v2', ''))
    expect(posts).toEqual(['/posts', '/posts/55'])
    const first = (calls[0].body as { content: string }).content
    const second = (calls[1].body as { content: string }).content
    expect(first).toContain('hidden')
    expect(second).toContain('share-offsite/?url=https%3A%2F%2Fsite.fr%2Fbonjour%2F')
    expect((await store.getContent('c_test1')).remote?.id).toBe('55')

    // Publication suivante : l'adresse est connue, un seul envoi.
    calls.length = 0
    await pub.publish({ contentId: 'c_test1', status: 'published' })
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
  })
})

const item = (patch: Partial<NewsItem>): NewsItem => ({ id: 'a', title: 'A', url: 'https://site.fr/actualites/a/', date: '2026-12-01T10:00:00Z', categories: [], tags: [], ...patch })

describe('filtres des actualités (B13)', () => {
  it('calcule la période à l’heure de Paris', () => {
    expect(periodOf('2026-12-31T23:30:00Z')).toBe('2027-01')
    expect(periodOf('2026-06-15T12:00:00Z')).toBe('2026-06')
  })

  it('ne propose que les catégories et périodes qui ont des actualités', () => {
    const f = buildFilters([
      item({ id: '1', date: '2026-11-03T10:00:00Z', categories: [{ name: 'Vie du club', slug: 'vie-du-club' }] }),
      item({ id: '2', date: '2026-12-03T10:00:00Z', categories: [{ name: 'Agenda', slug: 'agenda' }, { name: 'Vie du club', slug: 'vie-du-club' }] })
    ])
    expect(f.categories).toEqual([{ name: 'Agenda', slug: 'agenda', count: 1 }, { name: 'Vie du club', slug: 'vie-du-club', count: 2 }])
    expect(f.periods).toEqual([{ value: '2026-12', label: 'Décembre 2026', count: 1 }, { value: '2026-11', label: 'Novembre 2026', count: 1 }])
  })

  it('rend la liste triée, lisible sans script, avec les données de filtrage', () => {
    const html = renderNewsIndex([
      item({ id: 'old', title: 'Ancienne', date: '2026-01-10T10:00:00Z' }),
      item({ id: 'new', title: 'Nouvelle <b>', date: '2026-12-10T10:00:00Z', excerpt: 'Résumé', categories: [{ name: 'Presse', slug: 'presse' }], imageUrl: 'https://site.fr/medias/une.jpg', imageAlt: 'Photo' })
    ])
    const $ = cheerio.load(html)
    expect($('form.ed-news-filters').is('[hidden]')).toBe(true)
    expect($('select[name="categorie"] option').map((_, o) => $(o).attr('value')).get()).toEqual(['', 'presse'])
    expect($('select[name="periode"] option').map((_, o) => $(o).attr('value')).get()).toEqual(['', '2026-12', '2026-01'])
    const lis = $('li.ed-news-item')
    expect(lis.first().attr('data-categories')).toBe('presse')
    expect(lis.first().attr('data-period')).toBe('2026-12')
    expect(lis.first().find('h2').text()).toBe('Nouvelle <b>')
    expect(lis.first().find('time').text()).toBe('10 décembre 2026')
    expect(lis.first().find('img').attr('alt')).toBe('Photo')
    expect(lis.last().find('h2').text()).toBe('Ancienne')
    expect(renderNewsIndex([])).toContain('Aucune actualité publiée')
    expect(() => new Function(NEWS_FILTER_JS)).not.toThrow()
    expect(JSON.parse(newsIndexJson([item({})])).items).toHaveLength(1)
  })

  it('envoie date, noms et slugs des catégories et tags au connecteur REST', async () => {
    const settings: RestSettings = {
      baseUrl: 'https://api.site.fr', auth: { type: 'none' }, routes: { article: { create: 'POST /articles' } },
      fieldMap: { title: 'titre', date: 'date', categorySlugs: 'filtres.rubriques', categoryNames: 'rubriquesLibelles', tagSlugs: 'filtres.tags' },
      response: { id: 'id' }, remoteDrafts: false, scheduling: false
    }
    const { fn, calls } = fakeFetch(() => ({ json: { id: 1 } }))
    const out: OutgoingContent = {
      content: article(), html: '', blocksJson: [], output: 'html', remoteCategoryIds: ['5'], remoteTagIds: ['7'], seo: { title: 'T', description: 'D' },
      terms: { categories: [{ id: '5', name: 'Presse', slug: 'presse' }], tags: [{ id: '7', name: 'Été', slug: 'ete' }] }, date: '2026-12-17T09:00:00.000Z'
    }
    await new RestConnector(settings, '', { fetch: fn }).push(out, { status: 'published' })
    expect(calls[0].body).toEqual({ titre: 'Bonjour', date: '2026-12-17T09:00:00.000Z', filtres: { rubriques: ['presse'], tags: ['ete'] }, rubriquesLibelles: ['Presse'] })
  })

  it('génère la page « Actualités » et son index JSON pour l’export statique', async () => {
    const dir = await tempDir()
    const { fn } = fakeFetch(() => undefined)
    const st = new StaticConnector({ outDir: dir, publicBaseUrl: 'https://site.fr' }, undefined, { fetch: fn }, async (o) => o.html)
    const a1 = article({ id: 'c1', title: 'Un', slug: 'un', categoryIds: ['cat'], tagIds: ['t'], excerpt: 'Premier' })
    const a2 = article({ id: 'c2', title: 'Deux', slug: 'deux', locale: 'en' })
    for (const a of [a1, a2]) await st.push({ content: a, html: '', blocksJson: [], output: 'html', remoteCategoryIds: [], remoteTagIds: [], seo: { title: '', description: '' } }, { status: 'published' })
    const taxonomies = [{ id: 'cat', kind: 'category' as const, name: 'Presse', slug: 'presse' }, { id: 't', kind: 'tag' as const, name: 'Été', slug: 'ete' }]

    const items = buildNewsItems(await st.listRemote('article'), [a1, a2], taxonomies, [], 'fr')
    expect(items.map((i) => [i.title, i.url, i.categories])).toEqual([['Un', 'https://site.fr/actualites/un/', [{ name: 'Presse', slug: 'presse' }]]])

    const n = await writeStaticNewsIndex(st, { contents: [a1, a2], taxonomies, media: [] }, async (title, body, head) => `<title>${title}</title>${head}${body}`)
    expect(n).toBe(2)
    const html = await readFile(join(dir, 'actualites/index.html'), 'utf8')
    expect(html).toContain('<title>Actualités</title>')
    expect(html).toContain('data-categories="presse"')
    expect(html).toContain('<script>')
    const json = JSON.parse(await readFile(join(dir, 'actualites/index.json'), 'utf8'))
    expect(json.filters.categories).toEqual([{ name: 'Presse', slug: 'presse', count: 1 }])
  })
})
