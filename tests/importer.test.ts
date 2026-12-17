import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { htmlToBlocks, sanitizeRichText } from '../src/main/importer/htmlToBlocks'
import { SiteImporter, parseSitemap, robotsAllows } from '../src/main/importer/siteImport'
import { buildTemplate, fillTemplate, CONTENT_MARKER } from '../src/main/preview/template'
import { ProjectStore } from '../src/main/project/store'
import { MediaLibrary } from '../src/main/media/library'
import { fakeFetch, makePng, tempDir } from './helpers'

describe('conversion HTML vers blocs', () => {
  it('nettoie le HTML collé ou importé', () => {
    expect(sanitizeRichText('<p class="MsoNormal" style="color:red" onclick="x()">Hé <b>gras</b> <a href="javascript:x">lien</a> <a href="https://a.fr" target="_blank">ok</a></p><script>bad()</script>'))
      .toBe('<p>Hé <b>gras</b> <a>lien</a> <a href="https://a.fr">ok</a></p>')
    expect(sanitizeRichText('<div><span>texte</span></div>')).toBe('<p>texte</p>')
  })

  it('découpe titres, paragraphes, images, vidéos et citations', () => {
    const r = htmlToBlocks(`
      <h1>Titre de page</h1><p>Intro</p><h2>Partie</h2>
      <figure><img src="/img/a.jpg" alt="A"><figcaption>Légende</figcaption></figure>
      <p>Suite <em>texte</em></p>
      <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>
      <blockquote><p>Une phrase</p><cite>Ada</cite></blockquote>
      <iframe src="https://evil.example/x"></iframe>`, 'https://ancien.fr/page')
    expect(r.title).toBe('Titre de page')
    expect(r.blocks.map((b) => b.type)).toEqual(['richtext', 'heading', 'image', 'richtext', 'embed', 'quote'])
    expect(r.images).toEqual([{ src: 'https://ancien.fr/img/a.jpg', alt: 'A', caption: 'Légende' }])
    expect(r.warnings).toHaveLength(1)
  })
})

describe('robots.txt et sitemap', () => {
  const robots = `User-agent: *\nDisallow: /admin\nAllow: /admin/public\n\nUser-agent: EditeurPages\nDisallow: /prive`
  it('applique le groupe le plus spécifique et la règle la plus longue', () => {
    expect(robotsAllows(robots, 'https://s.fr/prive/x')).toBe(false)
    expect(robotsAllows(robots, 'https://s.fr/admin/x')).toBe(true) // notre groupe ne l'interdit pas
    expect(robotsAllows('User-agent: *\nDisallow: /admin\nAllow: /admin/public', 'https://s.fr/admin/public/a')).toBe(true)
    expect(robotsAllows('User-agent: *\nDisallow: /admin\nAllow: /admin/public', 'https://s.fr/admin/x')).toBe(false)
    expect(robotsAllows('', 'https://s.fr/x')).toBe(true)
  })
  it('lit les sitemaps et index de sitemaps', () => {
    expect(parseSitemap('<urlset><url><loc> https://s.fr/a </loc></url></urlset>').pages).toEqual(['https://s.fr/a'])
    expect(parseSitemap('<sitemapindex><sitemap><loc>https://s.fr/s1.xml</loc></sitemap></sitemapindex>').sitemaps).toEqual(['https://s.fr/s1.xml'])
  })
})

describe('reprise d’un site', () => {
  it('importe les pages autorisées avec leurs images et ignore celles interdites', async () => {
    const dir = await tempDir()
    const store = await ProjectStore.create(join(dir, 'p'), 'T')
    const lib = new MediaLibrary(store)
    const png = await readFile(await makePng(join(dir, 'i.png'), 50, 50))
    const { fn } = fakeFetch(() => undefined)
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nDisallow: /interdit')
      if (url.endsWith('/img.png')) return new Response(png)
      if (url.endsWith('/actu-1')) return new Response('<html><head><meta name="description" content="Desc"></head><body><main><h1>Actu 1</h1><p>Texte</p><img src="/img.png" alt="Logo"><img src="/absente.png"></main></body></html>')
      return fn(url, init)
    }) as typeof fetch
    const imp = new SiteImporter(store, lib, fetchFn, async () => undefined)
    const report = await imp.run({ urls: ['https://s.fr/actu-1', 'https://s.fr/interdit/x'], type: 'article', locale: 'fr' })
    expect(report.imported).toHaveLength(1)
    expect(report.skipped[0].reason).toContain('robots.txt')
    expect(report.missingImages).toHaveLength(1)
    const c = await store.getContent(report.imported[0].contentId)
    expect(c).toMatchObject({ title: 'Actu 1', slug: 'actu-1', status: 'draft', importedFrom: 'https://s.fr/actu-1' })
    expect(c.blocks.map((b) => b.type)).toEqual(['richtext', 'image'])
    expect((await lib.list())[0].alt).toBe('Logo')
  })
})

describe('gabarit d’aperçu', () => {
  it('construit un gabarit : URL absolues, styles intégrés, scripts retirés, zone vidée', async () => {
    const page = `<html><head><link rel="stylesheet" href="/css/site.css"><script src="/app.js"></script></head>
      <body><header><img src="/logo.png"><h1>Ancien titre</h1></header><main><div class="entry-content"><p>Ancien contenu</p></div></main></body></html>`
    const tpl = await buildTemplate('https://s.fr/actu/x', page, async (u) => (u === 'https://s.fr/css/site.css' ? 'body{background:url(img/bg.png)}' : ''))
    expect(tpl.selector).toBe('.entry-content')
    expect(tpl.html).toContain('src="https://s.fr/logo.png"')
    expect(tpl.html).toContain('url(https://s.fr/css/img/bg.png)')
    expect(tpl.html).not.toContain('<script')
    expect(tpl.html).not.toContain('Ancien contenu')
    expect(tpl.html).toContain(CONTENT_MARKER)
    const filled = fillTemplate(tpl.html, 'Nouveau <titre>', '<p>Nouveau $& contenu</p>')
    expect(filled).toContain('<h1>Nouveau &lt;titre&gt;</h1>')
    expect(filled).toContain('<p>Nouveau $& contenu</p>')
    expect(filled).toContain('ed-video__poster')
  })
})
