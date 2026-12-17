import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type { Article } from '../src/shared/model'

export async function tempDir(prefix = 'ed-'): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix))
}

export async function makePng(path: string, w = 800, h = 600): Promise<string> {
  await sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 50, b: 50 } } }).png().toFile(path)
  return path
}

export function article(patch: Partial<Article> = {}): Article {
  const now = new Date().toISOString()
  return {
    id: 'c_test1', type: 'article', title: 'Bonjour', slug: 'bonjour', locale: 'fr', translations: {}, status: 'draft',
    seo: {}, createdAt: now, updatedAt: now, excerpt: 'Résumé', categoryIds: [], tagIds: [], keywords: [], blocks: [], ...patch
  }
}

export interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }

/** Faux fetch : route -> réponse JSON. */
export function fakeFetch(routes: (call: Call) => { status?: number; json?: unknown; headers?: Record<string, string> } | undefined) {
  const calls: Call[] = []
  const fn = (async (input: string, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>))
    let body: unknown = init.body
    if (typeof init.body === 'string') { try { body = JSON.parse(init.body) } catch { /* brut */ } }
    const call = { url: String(input), method: init.method ?? 'GET', headers, body }
    calls.push(call)
    const r = routes(call) ?? { status: 404, json: { message: 'introuvable' } }
    return new Response(r.json === undefined ? '' : JSON.stringify(r.json), { status: r.status ?? 200, headers: r.headers })
  }) as unknown as typeof fetch
  return { fn, calls }
}
