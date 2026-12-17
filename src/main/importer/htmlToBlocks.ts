// Conversion d'un HTML existant (page de l'ancien site, contenu WordPress, copier-coller) en blocs.
import * as cheerio from 'cheerio'
import type { AnyNode, Element } from 'domhandler'
import type { Block } from '@shared/model'
import { parseVideoUrl } from '@shared/blocks'
import { newId } from '@shared/util'

const ALLOWED_TAGS = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'a', 'ul', 'ol', 'li', 'blockquote', 'sub', 'sup', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'h2', 'h3', 'h4'])

/** Nettoie un fragment HTML : balises de mise en forme simples, liens http(s)/mailto/tel uniquement, aucun style. */
export function sanitizeRichText(html: string): string {
  const $ = cheerio.load(`<div id="__root">${html}</div>`, null, false)
  const root = $('#__root')
  root.find('script, style, iframe, object, embed, form, input, button, svg, noscript').remove()
  // Les balises non autorisées sont remplacées par leur contenu.
  let changed = true
  while (changed) {
    changed = false
    root.find('*').each((_, el) => {
      const tag = (el as Element).tagName?.toLowerCase()
      if (!ALLOWED_TAGS.has(tag)) {
        const inner = $(el).contents()
        const block = ['div', 'section', 'article', 'header', 'footer', 'h1', 'h5', 'h6'].includes(tag)
        if (block && $(el).text().trim()) $(el).replaceWith(`<p>${$(el).html() ?? ''}</p>`)
        else $(el).replaceWith(inner)
        changed = true
        return false
      }
      return undefined
    })
  }
  root.find('*').each((_, el) => {
    const e = el as Element
    const href = e.tagName === 'a' ? e.attribs.href : undefined
    for (const name of Object.keys(e.attribs)) $(el).removeAttr(name)
    if (href && /^(https?:|mailto:|tel:|\/|#)/i.test(href.trim())) $(el).attr('href', href.trim())
  })
  return (root.html() ?? '').replace(/<p>\s*<\/p>/g, '').trim()
}

export interface ImageRef {
  src: string
  alt: string
  caption?: string
}

export interface ConvertResult {
  blocks: Block[]
  /** Images rencontrées : l'appelant les télécharge puis remplace `pending:<n>` par l'id du média. */
  images: ImageRef[]
  title?: string
  warnings: string[]
}

export function htmlToBlocks(html: string, baseUrl?: string): ConvertResult {
  const $ = cheerio.load(`<div id="__root">${html}</div>`, null, false)
  const blocks: Block[] = []
  const images: ImageRef[] = []
  const warnings: string[] = []
  let title: string | undefined
  let buffer: string[] = []

  const abs = (u: string | undefined) => {
    if (!u) return ''
    try {
      return baseUrl ? new URL(u, baseUrl).href : u
    } catch {
      return u
    }
  }
  const flush = () => {
    const html = sanitizeRichText(buffer.join(''))
    if (html) blocks.push({ id: newId('b'), type: 'richtext', props: { html } })
    buffer = []
  }
  const pushImage = (img: cheerio.Cheerio<AnyNode>, caption?: string) => {
    const src = abs(img.attr('data-src') || img.attr('src'))
    if (!src || src.startsWith('data:')) return
    images.push({ src, alt: (img.attr('alt') ?? '').trim(), caption })
    flush()
    blocks.push({ id: newId('b'), type: 'image', props: { mediaId: `pending:${images.length - 1}`, caption, align: 'none' } })
  }

  const visit = (nodes: cheerio.Cheerio<AnyNode>) => {
    nodes.each((_, node) => {
      if (node.type === 'text') {
        if ((node as unknown as { data: string }).data.trim()) buffer.push(`<p>${$(node).text()}</p>`)
        return
      }
      if (node.type !== 'tag') return
      const el = $(node)
      const tag = (node as Element).tagName.toLowerCase()
      if (tag === 'h1') {
        title ??= el.text().trim()
        return
      }
      if (/^h[2-6]$/.test(tag)) {
        flush()
        const level = Math.min(4, Math.max(2, Number(tag[1]))) as 2 | 3 | 4
        blocks.push({ id: newId('b'), type: 'heading', props: { level, text: el.text().trim() } })
        return
      }
      if (tag === 'img') return pushImage(el)
      if (tag === 'figure') {
        const img = el.find('img').first()
        const cap = el.find('figcaption').text().trim() || undefined
        const iframe = el.find('iframe').first()
        if (iframe.length) return visit(iframe)
        if (img.length) return pushImage(img, cap)
      }
      if (tag === 'iframe') {
        const src = abs(el.attr('src') || el.attr('data-src'))
        const yt = src.match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})/)
        const vm = src.match(/player\.vimeo\.com\/video\/(\d+)/)
        const url = yt ? `https://www.youtube.com/watch?v=${yt[1]}` : vm ? `https://vimeo.com/${vm[1]}` : undefined
        if (url && parseVideoUrl(url)) {
          flush()
          blocks.push({ id: newId('b'), type: 'embed', props: { url, title: el.attr('title') } })
        } else warnings.push(`Contenu intégré ignoré : ${src}`)
        return
      }
      if (tag === 'blockquote' && el.find('p').length <= 2) {
        flush()
        const cite = el.find('cite, footer').text().trim()
        el.find('cite, footer').remove()
        blocks.push({ id: newId('b'), type: 'quote', props: { text: el.text().trim(), author: cite || undefined } })
        return
      }
      if (['div', 'section', 'article', 'main', 'span'].includes(tag) && el.find('img, iframe, h2, h3, h4, figure').length) {
        visit(el.contents())
        return
      }
      if (tag === 'p' && el.find('img').length && !el.text().trim()) {
        el.find('img').each((_, img) => pushImage($(img)))
        return
      }
      if (['script', 'style', 'nav', 'form', 'noscript'].includes(tag)) return
      buffer.push($.html(node))
    })
  }
  visit($('#__root').contents())
  flush()
  return { blocks, images, title, warnings }
}
