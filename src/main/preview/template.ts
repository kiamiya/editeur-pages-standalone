// Aperçu fidèle, niveau 1 : gabarit capturé sur le site cible (en-tête, menu, pied de page, styles).
// Le gabarit est enregistré dans gabarit/<type>.html et fonctionne ensuite hors connexion
// (sauf polices et images référencées par adresse absolue, chargées depuis le site quand il est joignable).
import { promises as fs } from 'node:fs'
import * as cheerio from 'cheerio'
import type { ContentType } from '@shared/model'
import { BLOCKS_CSS, RUNTIME_JS } from '@shared/blocks'
import { escapeHtml } from '@shared/util'
import type { ProjectStore } from '../project/store'

export const CONTENT_MARKER = '<!--EDITEUR_CONTENU-->'
export const TITLE_MARKER = '<!--EDITEUR_TITRE-->'

/** Zones de contenu les plus courantes, de la plus précise à la plus large. */
export const CONTENT_SELECTOR_CANDIDATES = [
  '.entry-content', '.post-content', '.article-content', '.page-content', 'article .content',
  '[itemprop="articleBody"]', 'main article', 'article', 'main', '[role="main"]', '#content', '#main', '.content'
]

export function guessContentSelector($: cheerio.CheerioAPI): string | undefined {
  return CONTENT_SELECTOR_CANDIDATES.find((sel) => $(sel).length > 0 && $(sel).first().text().trim().length > 0)
}

function absolutize(base: string, value: string | undefined): string | undefined {
  if (!value || /^(data:|#|mailto:|tel:|javascript:)/i.test(value)) return value
  try {
    return new URL(value, base).href
  } catch {
    return value
  }
}

function rewriteCssUrls(css: string, cssUrl: string): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (_m, q, u) => `url(${q}${absolutize(cssUrl, u)}${q})`)
}

export interface CaptureResult {
  html: string
  selector: string
  stylesheets: number
}

/**
 * Transforme une page du site en gabarit : URL absolues, feuilles de style intégrées, scripts retirés,
 * zone de contenu vidée et remplacée par un marqueur.
 */
export async function buildTemplate(pageUrl: string, pageHtml: string, fetchText: (url: string) => Promise<string>, selector?: string): Promise<CaptureResult> {
  const $ = cheerio.load(pageHtml)
  const sel = selector || guessContentSelector($)
  if (!sel || $(sel).length === 0) throw new Error("Zone de contenu introuvable : indiquez son sélecteur CSS dans les réglages de l'aperçu.")

  $('script, noscript, iframe').remove()
  $('[src]').each((_, el) => void $(el).attr('src', absolutize(pageUrl, $(el).attr('src'))))
  $('[href]').each((_, el) => void $(el).attr('href', absolutize(pageUrl, $(el).attr('href'))))
  $('[srcset]').each((_, el) => {
    const v = $(el).attr('srcset')!
    $(el).attr('srcset', v.split(',').map((part) => {
      const [u, d] = part.trim().split(/\s+/)
      return [absolutize(pageUrl, u), d].filter(Boolean).join(' ')
    }).join(', '))
  })
  $('[style]').each((_, el) => void $(el).attr('style', rewriteCssUrls($(el).attr('style')!, pageUrl)))
  $('style').each((_, el) => void $(el).text(rewriteCssUrls($(el).text(), pageUrl)))

  // Feuilles de style intégrées pour un aperçu hors connexion.
  let count = 0
  for (const el of $('link[rel~="stylesheet"]').toArray()) {
    const href = $(el).attr('href')
    if (!href) continue
    try {
      const css = await fetchText(href)
      $(el).replaceWith(`<style data-source="${escapeHtml(href)}">${rewriteCssUrls(css, href)}</style>`)
      count++
    } catch {
      /* on garde le lien distant */
    }
  }

  const zone = $(sel).first()
  // Titre de la page : premier h1 hors de la zone de contenu, sinon le h1 de la zone.
  const h1 = $('h1').filter((_, el) => $(el).closest(sel).length === 0).first()
  zone.html(CONTENT_MARKER)
  if (h1.length) h1.html(TITLE_MARKER)
  else zone.prepend(`<h1>${TITLE_MARKER}</h1>`)
  $('title').text('Aperçu')

  return { html: $.html(), selector: sel, stylesheets: count }
}

export async function saveTemplate(store: ProjectStore, type: ContentType, html: string): Promise<void> {
  await fs.writeFile(store.path('gabarit', `${type}.html`), html, 'utf8')
}

export async function loadTemplate(store: ProjectStore, type: ContentType): Promise<string | undefined> {
  for (const t of [type, 'article', 'page'] as ContentType[]) {
    try {
      return await fs.readFile(store.path('gabarit', `${t}.html`), 'utf8')
    } catch {
      /* suivant */
    }
  }
  return undefined
}

export interface GenericTheme {
  fontFamily?: string
  primary?: string
  text?: string
}

/** Aperçu générique (niveau 3) : thème neutre paramétrable. */
export function genericTemplate(theme: GenericTheme = {}): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aperçu</title>
<style>:root{--ed-primary:${theme.primary ?? '#1d4ed8'}}body{margin:0;font-family:${theme.fontFamily ?? 'system-ui, sans-serif'};color:${theme.text ?? '#111827'};line-height:1.6}
header,footer{background:#f3f4f6;padding:1rem 2rem;color:#6b7280;font-size:.9rem}main{max-width:760px;margin:2rem auto;padding:0 1.25rem}img{max-width:100%;height:auto}a{color:var(--ed-primary)}</style>
</head><body><header>En-tête du site</header><main><h1>${TITLE_MARKER}</h1>${CONTENT_MARKER}</main><footer>Pied de page du site</footer></body></html>`
}

/** Injecte le contenu dans un gabarit, avec les styles et le script des blocs. */
export function fillTemplate(template: string, title: string, bodyHtml: string, opts: { extraHead?: string } = {}): string {
  const head = `<style>${BLOCKS_CSS}</style>${opts.extraHead ?? ''}`
  let html = template.split(TITLE_MARKER).join(escapeHtml(title)).replace(CONTENT_MARKER, () => bodyHtml)
  html = html.includes('</head>') ? html.replace('</head>', () => `${head}</head>`) : head + html
  const script = `<script>${RUNTIME_JS}</script>`
  html = html.includes('</body>') ? html.replace('</body>', () => `${script}</body>`) : html + script
  return html
}
