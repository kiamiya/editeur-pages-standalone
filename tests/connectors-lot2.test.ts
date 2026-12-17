import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { JoomlaConnector } from '../src/main/connectors/joomla'
import { DrupalConnector } from '../src/main/connectors/drupal'
import { ContentfulConnector, DirectusConnector, StrapiConnector, createHeadlessConnector } from '../src/main/connectors/headless'
import { StaticConnector } from '../src/main/connectors/static'
import type { OutgoingContent } from '../src/main/connectors/types'
import { article, fakeFetch, makePng, tempDir } from './helpers'

const out = (patch: Partial<OutgoingContent> = {}): OutgoingContent => ({
  content: article({ excerpt: 'Chapô' }), html: '<p>Bonjour</p>', blocksJson: [{ type: 'heading' }], output: 'html',
  remoteCategoryIds: ['5'], remoteTagIds: ['7'], seo: { title: 'T', description: 'D' }, ...patch
})

describe('connecteur Joomla', () => {
  const settings = { baseUrl: 'https://site.fr/', articlesCategoryId: '8', pagesCategoryId: '2' }

  it('envoie le jeton, crée l’article dans la catégorie choisie et programme avec publish_up', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/content/categories/8')) return { json: { data: { id: '8', type: 'categories', attributes: { title: 'Actualités' } } } }
      if (c.url.endsWith('/content/articles') && c.method === 'POST')
        return { json: { data: { id: '42', type: 'articles', attributes: { title: 'Bonjour', alias: 'bonjour', state: 1, modified: '2026-12-17 10:00:00', publish_up: '2026-12-20 20:00:00' } } } }
    })
    const j = new JoomlaConnector(settings, 'jeton', { fetch: fn })
    expect((await j.connect()).account).toContain('Actualités')
    expect(calls[0].url).toBe('https://site.fr/api/index.php/v1/content/categories/8')
    expect(calls[0].headers['X-Joomla-Token']).toBe('jeton')
    const ref = await j.push(out(), { status: 'scheduled', publishAt: '2026-12-20T20:00:00.000Z' })
    expect(calls[1].body).toMatchObject({ title: 'Bonjour', alias: 'bonjour', articletext: '<p>Bonjour</p>', catid: 5, state: 1, publish_up: '2026-12-20 20:00:00', tags: [7], language: '*' })
    expect(ref).toMatchObject({ id: '42', modifiedAt: '2026-12-17T10:00:00.000Z', publishedAt: '2026-12-20T20:00:00.000Z' })
  })

  it('range les pages dans leur catégorie, met à jour en PATCH et supprime vers la corbeille', async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { data: { id: '9', type: 'articles', attributes: { title: 'P', alias: 'p', state: 0 } } } }))
    const j = new JoomlaConnector(settings, 'jeton', { fetch: fn })
    await j.push(out({ content: { ...article(), type: 'page', blocks: [], remote: { id: '9' } } as never }), { status: 'draft' })
    expect(calls[0]).toMatchObject({ method: 'PATCH', url: 'https://site.fr/api/index.php/v1/content/articles/9' })
    expect(calls[0].body).toMatchObject({ catid: 2, state: 0 })
    await j.delete('article', '9')
    expect(calls[1].body).toEqual({ state: -2 })
    await expect(j.listRemote('event')).rejects.toThrow('événement')
  })

  it('envoie les images en base64 dans le dossier choisi et réutilise un tag existant', async () => {
    const dir = await tempDir()
    const png = await makePng(join(dir, 'p.png'), 10, 10)
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.includes('/tags?')) return { json: { data: [{ id: '3', type: 'tags', attributes: { alias: 'sport' } }] } }
      if (c.url.endsWith('/media/files')) return { json: { data: { id: 'x', attributes: {} } } }
    })
    const j = new JoomlaConnector({ ...settings, mediaFolder: 'actus' }, 'jeton', { fetch: fn })
    const ref = await j.uploadMedia({ localId: 'm', path: png, fileName: 'Photo été.png', mime: 'image/png', alt: 'a', sha256: 'h' })
    expect(ref.url).toBe('https://site.fr/images/actus/Photo-t-.png')
    expect((calls[0].body as { path: string }).path).toBe('local-images:/actus/Photo-t-.png')
    expect(await j.upsertTaxonomy({ id: 't', kind: 'tag', name: 'Sport', slug: 'sport' })).toEqual({ id: '3' })
  })
})

describe('connecteur Drupal', () => {
  it('s’authentifie en Basic, publie un nœud JSON:API avec alias, catégories et image de une', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url === 'https://site.fr/jsonapi') return { json: { meta: { links: { me: { meta: { id: 'u1' } } } } } }
      if (c.url.endsWith('/user/user/u1')) return { json: { data: { attributes: { display_name: 'Kia' } } } }
      if (c.url.endsWith('/node/article') && c.method === 'POST')
        return { json: { data: { type: 'node--article', id: 'uuid-1', attributes: { title: 'Bonjour', status: true, changed: '2026-12-17T10:00:00+00:00', created: '2026-12-17T10:00:00+00:00', path: { alias: '/bonjour' } } } } }
    })
    const d = new DrupalConnector({ baseUrl: 'https://site.fr', auth: 'basic', username: 'kia', categoryVocabulary: 'rubriques', categoryField: 'field_rubrique', tagVocabulary: 'tags', tagField: 'field_tags' }, 'mdp', { fetch: fn })
    expect((await d.connect()).account).toBe('Kia')
    expect(calls[0].headers.Authorization).toBe('Basic ' + Buffer.from('kia:mdp').toString('base64'))
    const ref = await d.push(out({ remoteCoverId: 'f1' }), { status: 'published' })
    const body = calls[2].body as { data: { type: string; attributes: Record<string, unknown>; relationships: Record<string, unknown> } }
    expect(calls[2].headers['Content-Type']).toBe('application/vnd.api+json')
    expect(body.data.type).toBe('node--article')
    expect(body.data.attributes).toMatchObject({ title: 'Bonjour', status: true, body: { value: '<p>Bonjour</p>', format: 'full_html', summary: 'Chapô' }, path: { alias: '/bonjour', pathauto: false } })
    expect(body.data.relationships).toEqual({
      field_rubrique: { data: [{ type: 'taxonomy_term--rubriques', id: '5' }] },
      field_tags: { data: [{ type: 'taxonomy_term--tags', id: '7' }] },
      field_image: { data: { type: 'file--file', id: 'f1', meta: { alt: 'Bonjour' } } }
    })
    expect(ref).toEqual({ id: 'uuid-1', url: 'https://site.fr/bonjour', modifiedAt: '2026-12-17T10:00:00+00:00', publishedAt: '2026-12-17T10:00:00+00:00' })
  })

  it('met à jour en PATCH, suit la pagination et envoie les fichiers en binaire', async () => {
    const dir = await tempDir()
    const png = await makePng(join(dir, 'p.png'), 10, 10)
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.includes('/node/page?page[offset]=50')) return { json: { data: [{ id: 'b', attributes: { title: 'B', status: true } }], links: {} } }
      if (c.url.includes('/node/page?')) return { json: { data: [{ id: 'a', attributes: { title: 'A', status: false, drupal_internal__nid: 4 } }], links: { next: { href: 'https://site.fr/jsonapi/node/page?page[offset]=50' } } } }
      if (c.url.endsWith('/node/article/field_image')) return { json: { data: { id: 'f9', attributes: { uri: { url: '/sites/default/files/p.png' } } } } }
      if (c.method === 'PATCH') return { json: { data: { id: 'a', attributes: { title: 'A', status: false, changed: 'c2' } } } }
    })
    const d = new DrupalConnector({ baseUrl: 'https://site.fr', auth: 'bearer' }, 'jeton', { fetch: fn })
    const items = await d.listRemote('page')
    expect(items.map((i) => [i.id, i.status, i.url])).toEqual([['a', 'draft', 'https://site.fr/node/4'], ['b', 'published', undefined]])
    expect(calls[0].headers.Authorization).toBe('Bearer jeton')
    const media = await d.uploadMedia({ localId: 'm', path: png, fileName: 'p.png', mime: 'image/png', alt: 'a', sha256: 'h' })
    expect(media).toMatchObject({ id: 'f9', url: 'https://site.fr/sites/default/files/p.png' })
    expect(calls[2].headers).toMatchObject({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'file; filename="p.png"' })
    await d.unpublish('page', 'a')
    expect(calls[3].body).toEqual({ data: { type: 'node--page', id: 'a', attributes: { status: false } } })
    expect(d.describe().contentTypes).toEqual(['article', 'page'])
  })
})

describe('CMS headless', () => {
  it('Strapi : publie avec status=published, envoie les blocs JSON et les relations par documentId', async () => {
    const { fn, calls } = fakeFetch((c) => (c.method === 'POST' ? { json: { data: { id: 1, documentId: 'doc1', updatedAt: 'u1', publishedAt: 'p1' } } } : undefined))
    const st = new StrapiConnector({ baseUrl: 'https://cms.site.fr', platform: 'strapi', categoryCollection: 'categories', tagCollection: 'tags' }, 'jeton', { fetch: fn })
    const ref = await st.push(out({ output: 'blocks', remoteCoverId: '12' }), { status: 'published' })
    expect(calls[0].url).toBe('https://cms.site.fr/api/articles?status=published')
    expect(calls[0].headers.Authorization).toBe('Bearer jeton')
    expect(calls[0].body).toEqual({ data: { title: 'Bonjour', slug: 'bonjour', blocks: [{ type: 'heading' }], excerpt: 'Chapô', cover: 12, categories: ['5'], tags: ['7'] } })
    expect(ref).toEqual({ id: 'doc1', modifiedAt: 'u1', publishedAt: 'p1' })
    await expect(st.unpublish()).rejects.toThrow('administration Strapi')
  })

  it('Strapi : distingue brouillons et contenus en ligne dans la liste', async () => {
    const { fn } = fakeFetch((c) => {
      if (c.url.includes('status=published')) return { json: { data: [{ id: 1, documentId: 'a', title: 'A' }], meta: { pagination: { pageCount: 1 } } } }
      if (c.url.includes('status=draft')) return { json: { data: [{ id: 2, documentId: 'a', title: 'A' }, { id: 3, documentId: 'b', title: 'B' }], meta: { pagination: { pageCount: 1 } } } }
    })
    const st = new StrapiConnector({ baseUrl: 'https://cms.site.fr', platform: 'strapi' }, 'jeton', { fetch: fn })
    expect((await st.listRemote('article')).map((i) => [i.id, i.status])).toEqual([['a', 'published'], ['b', 'draft']])
  })

  it('Directus : correspondance des champs, statut et relations par table de jonction', async () => {
    const { fn, calls } = fakeFetch((c) => (c.method === 'PATCH' ? { json: { data: { id: 3, date_updated: 'u2' } } } : undefined))
    const di = new DirectusConnector(
      { baseUrl: 'https://cms.site.fr', platform: 'directus', collections: { article: 'actualites' }, fields: { html: 'corps', seoDescription: 'meta_description' }, tagCollection: 'tags', junctionKeys: { tags: 'tags_id' } },
      'jeton', { fetch: fn }
    )
    const ref = await di.push(out({ content: article({ excerpt: 'Chapô', remote: { id: '3' } }) }), { status: 'draft' })
    expect(calls[0]).toMatchObject({ method: 'PATCH', url: 'https://cms.site.fr/items/actualites/3' })
    expect(calls[0].body).toEqual({ title: 'Bonjour', slug: 'bonjour', corps: '<p>Bonjour</p>', excerpt: 'Chapô', meta_description: 'D', status: 'draft', tags: [{ tags_id: '7' }] })
    expect(ref).toEqual({ id: '3', modifiedAt: 'u2' })
  })

  it('Contentful : champs localisés, version transmise et publication après mise à jour', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.method === 'GET' && c.url.endsWith('/entries/e1')) return { json: { sys: { id: 'e1', version: 4, publishedVersion: 3 }, fields: { autre: { fr: 'gardé' } } } }
      if (c.method === 'PUT' && c.url.endsWith('/entries/e1')) return { json: { sys: { id: 'e1', version: 5, publishedVersion: 3, updatedAt: 'u5' }, fields: {} } }
      if (c.method === 'PUT' && c.url.endsWith('/entries/e1/published')) return { json: { sys: { id: 'e1', version: 6, publishedVersion: 5, updatedAt: 'u6', publishedAt: 'p6' }, fields: {} } }
    })
    const cf = new ContentfulConnector({ baseUrl: 'https://site.fr', platform: 'contentful', spaceId: 'sp', fields: { excerpt: '' } }, 'cma', { fetch: fn })
    const ref = await cf.push(out({ content: article({ remote: { id: 'e1' } }) }), { status: 'published' })
    expect(calls[1].url).toBe('https://api.contentful.com/spaces/sp/environments/master/entries/e1')
    expect(calls[1].headers['X-Contentful-Version']).toBe('4')
    expect(calls[1].body).toEqual({ fields: { autre: { fr: 'gardé' }, title: { fr: 'Bonjour' }, slug: { fr: 'bonjour' }, body: { fr: '<p>Bonjour</p>' } } })
    expect(calls[2].headers['X-Contentful-Version']).toBe('5')
    expect(ref).toEqual({ id: 'e1', modifiedAt: 'u6', publishedAt: 'p6' })
  })

  it('Contentful : envoi d’une image, traitement puis publication de l’asset', async () => {
    const dir = await tempDir()
    const png = await makePng(join(dir, 'p.png'), 10, 10)
    let polls = 0
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/spaces/sp/uploads')) return { json: { sys: { id: 'up1' } } }
      if (c.url.endsWith('/assets') && c.method === 'POST') return { json: { sys: { id: 'as1', version: 1 }, fields: {} } }
      if (c.url.endsWith('/process')) return { json: {} }
      if (c.url.endsWith('/assets/as1') && c.method === 'GET')
        return ++polls < 2 ? { json: { sys: { id: 'as1', version: 2 }, fields: { file: { fr: {} } } } } : { json: { sys: { id: 'as1', version: 3 }, fields: { file: { fr: { url: '//images.ctfassets.net/p.png' } } } } }
      if (c.url.endsWith('/assets/as1/published')) return { json: { sys: { id: 'as1', version: 4, updatedAt: 'u' }, fields: {} } }
    })
    const cf = new ContentfulConnector({ baseUrl: 'https://site.fr', platform: 'contentful', spaceId: 'sp' }, 'cma', { fetch: fn })
    cf.pollDelayMs = 0
    const ref = await cf.uploadMedia({ localId: 'm', path: png, fileName: 'p.png', mime: 'image/png', alt: 'Photo', sha256: 'h' })
    expect(ref).toEqual({ id: 'as1', url: 'https://images.ctfassets.net/p.png', modifiedAt: 'u', hash: 'h' })
    expect(calls[0].url).toBe('https://upload.contentful.com/spaces/sp/uploads')
    expect(calls.find((c) => c.url.endsWith('/assets/as1/published'))!.headers['X-Contentful-Version']).toBe('3')
  })

  it('refuse une plateforme inconnue et exige le jeton', () => {
    const { fn } = fakeFetch(() => undefined)
    expect(() => createHeadlessConnector({ baseUrl: 'https://x', platform: 'autre' as never }, 'j', { fetch: fn })).toThrow('Strapi')
    expect(() => createHeadlessConnector({ baseUrl: 'https://x', platform: 'directus' }, '', { fetch: fn })).toThrow('Jeton')
  })
})

// Vrais processus Git : lents sur les postes et runners Windows (plusieurs secondes par test).
describe('export statique vers un dépôt Git', { timeout: 60_000 }, () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

  it('commit et envoie chaque publication, et récupère celles des autres postes', async () => {
    const root = await tempDir()
    const remote = join(root, 'distant.git')
    git(root, 'init', '--bare', '-b', 'main', remote)
    const { fn } = fakeFetch(() => undefined)
    const wrap = async (o: OutgoingContent) => `<html>${o.html}</html>`
    const gitCfg = { remote, branch: 'main', authorName: 'Test', authorEmail: 'test@exemple.fr' }

    const posteA = new StaticConnector({ outDir: join(root, 'a'), publicBaseUrl: 'https://site.fr', git: gitCfg }, undefined, { fetch: fn }, wrap)
    await posteA.connect()
    await posteA.push(out(), { status: 'published' })
    expect(git(remote, 'log', '--format=%s', 'main')).toBe('Publication : Bonjour')
    expect(git(remote, 'show', 'main:actualites/bonjour/index.html')).toBe('<html><p>Bonjour</p></html>')

    // Un second poste clone le dépôt, publie, et le premier récupère sa publication avant la sienne.
    const posteB = new StaticConnector({ outDir: join(root, 'b'), publicBaseUrl: 'https://site.fr', git: gitCfg }, undefined, { fetch: fn }, wrap)
    await posteB.connect()
    await posteB.push(out({ content: article({ id: 'c_test2', title: 'Second', slug: 'second' }) }), { status: 'published' })
    await posteA.push(out({ html: '<p>Modifié</p>' }), { status: 'published' })
    expect(git(remote, 'log', '--format=%s', 'main').split('\n')).toEqual(['Publication : Bonjour', 'Publication : Second', 'Publication : Bonjour'])
    expect((await posteA.listRemote('article')).map((i) => i.title).sort()).toEqual(['Bonjour', 'Second'])

    // Rien de nouveau : pas de commit vide.
    await posteA.writeFile('agenda/agenda.ics', 'BEGIN:VCALENDAR')
    await posteA.writeFile('agenda/agenda.ics', 'BEGIN:VCALENDAR')
    expect(git(remote, 'log', '--format=%s', 'main').split('\n')).toHaveLength(4)

    await posteA.unpublish('article', 'c_test2')
    expect(git(remote, 'log', '-1', '--format=%s', 'main')).toBe('Retrait : Second')
    await expect(readFile(join(root, 'a', 'actualites/second/index.html'))).rejects.toThrow()
  })

  it('fonctionne sans dépôt distant (commits locaux) et signale l’absence de Git', async () => {
    const root = await tempDir()
    const { fn } = fakeFetch(() => undefined)
    const st = new StaticConnector({ outDir: root, git: {} }, undefined, { fetch: fn }, async (o) => o.html)
    await writeFile(join(root, 'deja-la.txt'), 'x')
    await st.connect()
    await st.push(out(), { status: 'published' })
    expect(git(root, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(git(root, 'log', '--format=%s')).toBe('Publication : Bonjour')

    const absent = new StaticConnector({ outDir: await tempDir(), git: {} }, undefined, { fetch: fn }, async (o) => o.html, undefined, async () => {
      throw new Error('Git n’est pas installé sur ce poste (installez Git for Windows).')
    })
    await expect(absent.connect()).rejects.toThrow('Git for Windows')
  })
})

describe('branchement dans le catalogue', () => {
  it('crée les connecteurs du lot 2 depuis la configuration du site et active Git par sa case', async () => {
    const { createConnector, staticSettings } = await import('../src/main/connectors')
    const { fn } = fakeFetch(() => undefined)
    const deps = { ctx: { fetch: fn }, secret: 'x', wrap: async () => '' }
    const site = (connector: string, settings: Record<string, unknown>) => ({ id: 's', name: 'S', baseUrl: 'https://site.fr', connector, output: 'html', settings }) as never
    expect(createConnector(site('joomla', { articlesCategoryId: '8' }), deps)).toBeInstanceOf(JoomlaConnector)
    expect(createConnector(site('drupal', { username: 'k' }), deps)).toBeInstanceOf(DrupalConnector)
    expect(createConnector(site('headless', {}), deps)).toBeInstanceOf(StrapiConnector)
    expect(createConnector(site('headless', { platform: 'directus' }), deps)).toBeInstanceOf(DirectusConnector)
    expect(staticSettings(site('static', { outDir: 'd', gitEnabled: false, git: { remote: 'r' } })).git).toBeUndefined()
    expect(staticSettings(site('static', { outDir: 'd', gitEnabled: true, git: { remote: 'r' } })).git).toEqual({ remote: 'r' })
  })
})
