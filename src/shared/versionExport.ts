// Export d'une version de l'historique en page HTML de relecture.
import { escapeHtml } from './util'

export interface VersionMeta {
  savedAt: string
  label?: string
  published?: boolean
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Date locale lisible : « 21/12/2026 à 11:23 ». */
export function fmtVersionDate(iso: string): string {
  const d = new Date(iso)
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} à ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Nom de fichier proposé : « mon-article_version-2026-12-21_11h23.html ». */
export function versionFileName(slug: string, savedAt: string): string {
  const d = new Date(savedAt)
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}h${pad(d.getMinutes())}`
  return `${slug || 'contenu'}_version-${stamp}.html`
}

/** Bandeau en tête de page : indique au relecteur quelle version il lit. */
export function versionBanner(v: VersionMeta): string {
  const parts = [`Version du ${fmtVersionDate(v.savedAt)}`]
  if (v.label) parts.push(escapeHtml(v.label))
  if (v.published) parts.push('publiée')
  return (
    `<div class="ed-version-banner" style="margin:0;padding:8px 16px;background:#fff8e1;border-bottom:1px solid #e0c060;` +
    `color:#5a4500;font:14px/1.4 system-ui,sans-serif">Copie de relecture · ${parts.join(' · ')}</div>`
  )
}

/** Insère le bandeau juste après l'ouverture de <body> (ou en tête si le gabarit n'en a pas). */
export function insertBanner(html: string, banner: string): string {
  const m = /<body[^>]*>/i.exec(html)
  if (!m) return banner + html
  const at = m.index + m[0].length
  return html.slice(0, at) + banner + html.slice(at)
}
