// Sections et menu du site (B05) : une section est une page de premier niveau (ou un groupe de pages)
// ajoutée à la navigation. L'arborescence vient de la page parente, l'ordre de `menu.order`.

import type { Page } from './model'

export interface MenuNode {
  page: Page
  label: string
  children: MenuNode[]
}

const byOrder = (a: Page, b: Page) => (a.menu?.order ?? Number.MAX_SAFE_INTEGER) - (b.menu?.order ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title, 'fr')

/** Pages enfants directes, triées dans l'ordre du menu. */
export function childPages(pages: Page[], parentId: string | undefined): Page[] {
  return pages.filter((p) => (p.parentId ?? undefined) === parentId && p.id !== parentId).sort(byOrder)
}

/** Identifiants de la page et de toutes ses descendantes (pour interdire une boucle de pages parentes). */
export function descendantIds(pages: Page[], id: string): Set<string> {
  const out = new Set<string>([id])
  let grew = true
  while (grew) {
    grew = false
    for (const p of pages)
      if (p.parentId && out.has(p.parentId) && !out.has(p.id)) {
        out.add(p.id)
        grew = true
      }
  }
  return out
}

/**
 * Arbre du menu : seules les pages marquées « dans le menu » y figurent. Une page affichée dont
 * la parente ne l'est pas remonte sous l'ancêtre affiché le plus proche (ou au premier niveau).
 */
export function buildMenuTree(pages: Page[]): MenuNode[] {
  const byId = new Map(pages.map((p) => [p.id, p]))
  const shownAncestor = (p: Page): string | undefined => {
    const seen = new Set<string>([p.id])
    let cur = p.parentId ? byId.get(p.parentId) : undefined
    while (cur && !seen.has(cur.id)) {
      if (cur.menu?.show) return cur.id
      seen.add(cur.id)
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    return undefined
  }
  const shown = pages.filter((p) => p.menu?.show && p.status !== 'archived')
  const build = (parent: string | undefined): MenuNode[] =>
    shown
      .filter((p) => shownAncestor(p) === parent)
      .sort(byOrder)
      .map((page) => ({ page, label: page.menu?.label?.trim() || page.title, children: build(page.id) }))
  return build(undefined)
}

/** Ordre suivant pour une nouvelle page sous ce parent. */
export function nextMenuOrder(pages: Page[], parentId: string | undefined): number {
  return childPages(pages, parentId).reduce((m, p) => Math.max(m, p.menu?.order ?? 0), 0) + 1
}

/** Déplace une page d'un cran parmi ses sœurs ; renvoie les pages dont l'ordre change (1, 2, 3…). */
export function movePage(pages: Page[], id: string, delta: -1 | 1): Page[] {
  const page = pages.find((p) => p.id === id)
  if (!page) return []
  const siblings = childPages(pages, page.parentId)
  const i = siblings.findIndex((p) => p.id === id)
  const j = i + delta
  if (i < 0 || j < 0 || j >= siblings.length) return []
  ;[siblings[i], siblings[j]] = [siblings[j], siblings[i]]
  return siblings
    .map((p, k) => ({ p, order: k + 1 }))
    .filter(({ p, order }) => p.menu?.order !== order)
    .map(({ p, order }) => ({ ...p, menu: { show: p.menu?.show ?? false, label: p.menu?.label, order } }))
}
