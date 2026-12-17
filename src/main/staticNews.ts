// Export statique : page « Actualités » filtrable (B13) et index JSON, régénérés après chaque publication
// ou dépublication d'une actualité.
import { posix } from 'node:path'
import type { Article, Content, Media, Taxonomy } from '@shared/model'
import { NEWS_CSS, NEWS_FILTER_JS, newsIndexJson, renderNewsIndex, type NewsItem } from '@shared/newsIndex'
import type { RemoteItem } from './connectors/types'

export interface StaticNewsTarget {
  listRemote(type: 'article'): Promise<RemoteItem[]>
  writeFile(rel: string, data: string): Promise<void>
}

/** Actualités publiées sur l'export statique, complétées par le contenu local (catégories, résumé, image). */
export function buildNewsItems(remote: RemoteItem[], contents: Content[], taxonomies: Taxonomy[], media: Media[], locale?: string): NewsItem[] {
  const byId = new Map(contents.map((c) => [c.id, c]))
  const term = (id: string) => {
    const t = taxonomies.find((x) => x.id === id)
    return t ? { name: t.name, slug: t.slug } : undefined
  }
  const items: NewsItem[] = []
  for (const r of remote) {
    const c = byId.get(r.id)
    if (!c || c.type !== 'article' || !r.url) continue
    if (locale && c.locale !== locale) continue
    const a = c as Article
    const cover = a.coverMediaId ? media.find((m) => m.id === a.coverMediaId) : undefined
    items.push({
      id: a.id,
      title: a.title,
      url: r.url,
      date: r.date ?? a.publishAt ?? a.createdAt,
      excerpt: a.excerpt || undefined,
      imageUrl: cover ? (cover.remoteVariants?.une?.url ?? cover.remote?.url) : undefined,
      imageAlt: cover?.alt,
      categories: a.categoryIds.map(term).filter((x): x is { name: string; slug: string } => !!x),
      tags: a.tagIds.map(term).filter((x): x is { name: string; slug: string } => !!x)
    })
  }
  return items
}

/** Écrit <dossier des actualités>/index.html et index.json. */
export async function writeStaticNewsIndex(
  target: StaticNewsTarget,
  data: { contents: Content[]; taxonomies: Taxonomy[]; media: Media[]; locale?: string; articlesPath?: string },
  wrapPage: (title: string, body: string, extraHead: string) => Promise<string>
): Promise<number> {
  const items = buildNewsItems(await target.listRemote('article'), data.contents, data.taxonomies, data.media, data.locale)
  const dir = data.articlesPath ?? 'actualites'
  const body = renderNewsIndex(items) + `<script>${NEWS_FILTER_JS}</script>`
  await target.writeFile(posix.join(dir, 'index.html'), await wrapPage('Actualités', body, `<style>${NEWS_CSS}</style>`))
  await target.writeFile(posix.join(dir, 'index.json'), newsIndexJson(items))
  return items.length
}
