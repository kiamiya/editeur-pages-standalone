// Reprise du site existant par analyse des pages (quand aucun connecteur ne couvre l'ancien site).
// Respecte robots.txt, limite le rythme (1 page par seconde par défaut), garde l'URL d'origine.
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as cheerio from 'cheerio'
import type { Article, Block, Content, Page } from '@shared/model'
import { newId, slugify } from '@shared/util'
import type { MediaLibrary } from '../media/library'
import type { ProjectStore } from '../project/store'
import { guessContentSelector } from '../preview/template'
import { htmlToBlocks } from './htmlToBlocks'

export const USER_AGENT = 'EditeurPages/0.1 (reprise de contenus autorisee)'

export interface ImportReport {
  imported: { url: string; contentId: string; title: string }[]
  toCheck: { url: string; reason: string }[]
  missingImages: { page: string; src: string }[]
  skipped: { url: string; reason: string }[]
}

/** Interprète robots.txt pour notre robot (groupes « * » et le nôtre, règles Disallow/Allow les plus longues). */
export function robotsAllows(robotsTxt: string, url: string, agent = 'EditeurPages'): boolean {
  const path = new URL(url).pathname + new URL(url).search
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = []
  let current: (typeof groups)[number] | undefined
  let lastWasAgent = false
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const m = line.match(/^([\w-]+)\s*:\s*(.*)$/)
    if (!m) continue
    const key = m[1].toLowerCase()
    const value = m[2].trim()
    if (key === 'user-agent') {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
    } else {
      lastWasAgent = false
      if (current && (key === 'disallow' || key === 'allow') && value) current.rules.push({ allow: key === 'allow', path: value })
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a)))
  const applicable = mine.length ? mine : groups.filter((g) => g.agents.includes('*'))
  let best: { allow: boolean; len: number } | undefined
  for (const r of applicable.flatMap((g) => g.rules)) {
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'))
    if (re.test(path) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length }
  }
  return best ? best.allow : true
}

export function parseSitemap(xml: string): { pages: string[]; sitemaps: string[] } {
  const $ = cheerio.load(xml, { xmlMode: true })
  return {
    pages: $('urlset > url > loc').toArray().map((e) => $(e).text().trim()),
    sitemaps: $('sitemapindex > sitemap > loc').toArray().map((e) => $(e).text().trim())
  }
}

export interface SiteImportOptions {
  urls: string[]
  type: 'article' | 'page'
  selector?: string
  delayMs?: number
  locale: string
  onProgress?: (done: number, total: number, url: string) => void
  signal?: AbortSignal
}

export class SiteImporter {
  private robots = new Map<string, string>()

  constructor(
    private store: ProjectStore,
    private library: MediaLibrary,
    private fetchFn: typeof fetch,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
  ) {}

  private async get(url: string): Promise<Response> {
    return this.fetchFn(url, { headers: { 'User-Agent': USER_AGENT } })
  }

  private async allowed(url: string): Promise<boolean> {
    const origin = new URL(url).origin
    if (!this.robots.has(origin)) {
      try {
        const r = await this.get(origin + '/robots.txt')
        this.robots.set(origin, r.ok ? await r.text() : '')
      } catch {
        this.robots.set(origin, '')
      }
    }
    return robotsAllows(this.robots.get(origin)!, url)
  }

  /** Liste les pages d'un site à partir de son sitemap.xml (index de sitemaps compris). */
  async discover(siteUrl: string, max = 2000): Promise<string[]> {
    const origin = new URL(siteUrl).origin
    const queue = [origin + '/sitemap.xml', origin + '/sitemap_index.xml', origin + '/wp-sitemap.xml']
    const seen = new Set<string>()
    const pages = new Set<string>()
    while (queue.length && pages.size < max) {
      const u = queue.shift()!
      if (seen.has(u)) continue
      seen.add(u)
      try {
        const r = await this.get(u)
        if (!r.ok) continue
        const { pages: p, sitemaps } = parseSitemap(await r.text())
        p.forEach((x) => pages.add(x))
        queue.push(...sitemaps)
      } catch {
        /* sitemap suivant */
      }
    }
    return [...pages].slice(0, max)
  }

  async run(opts: SiteImportOptions): Promise<ImportReport> {
    const report: ImportReport = { imported: [], toCheck: [], missingImages: [], skipped: [] }
    const delay = opts.delayMs ?? 1000
    let i = 0
    for (const url of opts.urls) {
      if (opts.signal?.aborted) break
      opts.onProgress?.(i++, opts.urls.length, url)
      if (!(await this.allowed(url))) {
        report.skipped.push({ url, reason: 'Interdit par robots.txt' })
        continue
      }
      try {
        const res = await this.get(url)
        if (!res.ok) {
          report.skipped.push({ url, reason: `Erreur ${res.status}` })
          continue
        }
        const html = await res.text()
        const $ = cheerio.load(html)
        const sel = opts.selector || guessContentSelector($)
        if (!sel) {
          report.toCheck.push({ url, reason: 'Zone de contenu introuvable' })
          continue
        }
        const zone = $(sel).first()
        const pageTitle = $('h1').first().text().trim() || $('title').text().trim()
        const conv = htmlToBlocks(zone.html() ?? '', url)
        const blocks = await this.resolveImages(conv.blocks, conv.images, url, report)
        const now = new Date().toISOString()
        const slug = slugify(new URL(url).pathname.split('/').filter(Boolean).pop() ?? pageTitle) || newId()
        const description = $('meta[name="description"]').attr('content')?.trim()
        const base = {
          id: newId('c'), title: conv.title || pageTitle || slug, slug, locale: opts.locale, translations: {},
          status: 'draft' as const, seo: { description }, createdAt: now, updatedAt: now, blocks,
          // L'URL d'origine est gardée pour les redirections (gérées par le site).
          remote: undefined, importedFrom: url
        }
        const content: Content =
          opts.type === 'article'
            ? ({ ...base, type: 'article', excerpt: description ?? '', categoryIds: [], tagIds: [], keywords: [] } as Article)
            : ({ ...base, type: 'page' } as Page)
        await this.store.saveContent(content, { label: `Importé de ${url}` })
        report.imported.push({ url, contentId: content.id, title: content.title })
        if (conv.warnings.length) report.toCheck.push({ url, reason: conv.warnings.join(' ; ') })
        if (blocks.length === 0) report.toCheck.push({ url, reason: 'Aucun contenu reconnu' })
      } catch (e) {
        report.skipped.push({ url, reason: (e as Error).message })
      }
      if (delay) await this.sleep(delay)
    }
    return report
  }

  /** Télécharge les images repérées dans la médiathèque et remplace les références provisoires. */
  async resolveImages(blocks: Block[], images: { src: string; alt: string; caption?: string }[], page: string, report: ImportReport): Promise<Block[]> {
    const ids: (string | undefined)[] = []
    for (const img of images) {
      try {
        if (!(await this.allowed(img.src))) throw new Error('robots.txt')
        const r = await this.get(img.src)
        if (!r.ok) throw new Error(String(r.status))
        const name = decodeURIComponent(new URL(img.src).pathname.split('/').pop() || 'image.jpg')
        const tmp = join(tmpdir(), `import-${newId()}-${name.replace(/[^\w.-]/g, '_')}`)
        await fs.writeFile(tmp, Buffer.from(await r.arrayBuffer()))
        try {
          const m = await this.library.import(tmp, { alt: img.alt, folder: 'Import' })
          ids.push(m.id)
        } finally {
          await fs.rm(tmp, { force: true })
        }
      } catch {
        ids.push(undefined)
        report.missingImages.push({ page, src: img.src })
      }
    }
    return blocks.flatMap((b) => {
      if (b.type === 'image' && b.props.mediaId.startsWith('pending:')) {
        const id = ids[Number(b.props.mediaId.slice(8))]
        return id ? [{ ...b, props: { ...b.props, mediaId: id } }] : []
      }
      return [b]
    })
  }
}
