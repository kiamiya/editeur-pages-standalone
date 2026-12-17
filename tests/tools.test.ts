import { describe, expect, it } from 'vitest'
import { TOOLS, fieldVisible, getPath, isAvailable, missingFields, setPath, toolFor } from '../src/shared/catalog'
import type { EventContent, SiteConfig } from '../src/shared/model'
import { secretKeyOf } from '../src/shared/model'
import { createConnector, staticSettings } from '../src/main/connectors'
import { WordPressConnector } from '../src/main/connectors/wordpress'
import { fromLocalDateTime, toLocalDateTime } from '../src/main/connectors/wpEvents'
import type { OutgoingContent } from '../src/main/connectors/types'
import { fakeFetch } from './helpers'

const event = (patch: Partial<EventContent> = {}): EventContent => {
  const now = new Date().toISOString()
  return {
    id: 'c_ev', type: 'event', title: 'Concert', slug: 'concert', locale: 'fr', translations: {}, status: 'draft', seo: {}, createdAt: now, updatedAt: now,
    startAt: '2026-12-20T19:30:00.000Z', endAt: '2026-12-20T22:00:00.000Z', allDay: false, location: 'Salle des fêtes', registrationUrl: 'https://billets.fr/c',
    categoryIds: [], blocks: [], ...patch
  }
}
const outEvent = (e: EventContent): OutgoingContent => ({ content: e, html: '<p>Programme</p>', blocksJson: [], output: 'html', remoteCategoryIds: [], remoteTagIds: [], seo: { title: 'T', description: 'D' } })
const site = (patch: Partial<SiteConfig>): SiteConfig => ({ id: 's1', name: 'S', baseUrl: 'https://site.fr', connector: 'wordpress', output: 'html', settings: {}, ...patch })

describe('catalogue des outils', () => {
  it('décrit chaque outil une seule fois, avec les connecteurs livrés marqués disponibles', () => {
    expect(new Set(TOOLS.map((t) => t.kind)).size).toBe(TOOLS.length)
    expect(TOOLS.filter((t) => t.availability === 'disponible').map((t) => t.kind).sort()).toEqual(['drupal', 'headless', 'joomla', 'rest', 'shopify', 'static', 'webflow', 'wix', 'wordpress'])
    expect(isAvailable('squarespace')).toBe(false)
  })

  it('ne déclare aucun champ de secret dans les réglages', () => {
    for (const t of TOOLS) for (const f of t.fields) expect(f.key).not.toMatch(/password|secret|token|jeton|apikey|^cle/i)
  })

  it('lit et écrit les réglages par chemin pointé, et retire une valeur vide', () => {
    let s: Record<string, unknown> = { sftp: { host: 'a' } }
    s = setPath(s, 'sftp.port', 22)
    s = setPath(s, 'events.mode', 'tec')
    expect(s).toEqual({ sftp: { host: 'a', port: 22 }, events: { mode: 'tec' } })
    expect(getPath(s, 'sftp.host')).toBe('a')
    expect(getPath(setPath(s, 'sftp.host', ''), 'sftp')).toEqual({ port: 22 })
    expect(setPath(s, '', { x: 1 })).toEqual({ x: 1 })
  })

  it('affiche les champs selon les autres réglages et signale les champs obligatoires', () => {
    const wp = toolFor('wordpress')
    const restBase = wp.fields.find((f) => f.key === 'events.restBase')!
    expect(fieldVisible(restBase, {}, wp)).toBe(false)
    expect(fieldVisible(restBase, { events: { mode: 'cpt' } }, wp)).toBe(true)
    expect(missingFields('wordpress', '', {})).toEqual(['Adresse du site', 'Identifiant WordPress'])
    expect(missingFields('wordpress', 'https://site.fr', { username: 'kia' })).toEqual([])
    expect(missingFields('static', 'https://site.fr', { sftpEnabled: true })).toEqual(['Dossier local de génération'])
  })

  it('range le secret sous une clé déduite de l’outil, en gardant celle des anciens projets', () => {
    expect(secretKeyOf({ id: 's9' })).toBe('site:s9')
    expect(secretKeyOf({ id: 's9', secretKey: 'ancienne' })).toBe('ancienne')
  })

  it('signale qu’un outil sans API de publication (Squarespace) ne peut pas recevoir de contenus', () => {
    expect(toolFor('squarespace').availability).toBe('indisponible')
    expect(() => createConnector(site({ connector: 'squarespace' }), { ctx: { fetch }, secret: undefined, wrap: async () => '' })).toThrow(/Squarespace : publication impossible/)
  })

  it('n’active le SFTP de l’export statique que si la case est cochée', () => {
    const sftp = { host: 'h', username: 'u', remoteDir: '/w' }
    expect(staticSettings(site({ connector: 'static', settings: { outDir: 'C:\\x', sftpEnabled: false, sftp } })).sftp).toBeUndefined()
    expect(staticSettings(site({ connector: 'static', settings: { outDir: 'C:\\x', sftpEnabled: true, sftp } })).sftp).toEqual(sftp)
    // Projets créés avant le panneau : SFTP actif dès qu'un serveur est renseigné.
    expect(staticSettings(site({ connector: 'static', settings: { outDir: 'C:\\x', sftp } })).sftp).toEqual(sftp)
  })
})

describe('événements WordPress selon l’extension d’agenda', () => {
  it('convertit les dates locales dans le fuseau du site, heure d’été comprise', () => {
    expect(toLocalDateTime('2026-12-20T19:30:00.000Z', 'Europe/Paris')).toBe('2026-12-20 20:30:00')
    expect(toLocalDateTime('2026-07-14T20:00:00.000Z', 'Europe/Paris')).toBe('2026-07-14 22:00:00')
    expect(fromLocalDateTime('2026-12-20 20:30:00', 'Europe/Paris')).toBe('2026-12-20T19:30:00.000Z')
    expect(fromLocalDateTime('2026-07-14 22:00', 'Europe/Paris')).toBe('2026-07-14T20:00:00.000Z')
  })

  it('sans extension, ne propose pas d’événements', () => {
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k' }, 'p', { fetch })
    expect(wp.describe().contentTypes).toEqual(['article', 'page'])
  })

  it('publie vers The Events Calendar par son API, puis met à jour le même événement', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.includes('/tribe/events/v1/events') && c.method === 'POST')
        return { json: { id: 77, url: 'https://site.fr/event/concert/', status: 'publish', title: 'Concert', modified_utc: '2026-12-17 10:00:00', date_utc: '2026-12-17 10:00:00' } }
    })
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k', events: { mode: 'tec', timeZone: 'Europe/Paris' } }, 'p', { fetch: fn })
    expect(wp.describe().contentTypes).toContain('event')
    const ref = await wp.push(outEvent(event()), { status: 'published' })
    expect(calls[0].url).toBe('https://site.fr/wp-json/tribe/events/v1/events')
    expect(calls[0].body).toMatchObject({
      title: 'Concert', description: '<p>Programme</p>', status: 'publish', start_date: '2026-12-20 20:30:00', end_date: '2026-12-20 23:00:00',
      all_day: false, timezone: 'Europe/Paris', website: 'https://billets.fr/c', venue: { venue: 'Salle des fêtes' }
    })
    expect(ref).toEqual({ id: '77', url: 'https://site.fr/event/concert/', modifiedAt: '2026-12-17T10:00:00.000Z', publishedAt: '2026-12-17T10:00:00.000Z' })
    await wp.push(outEvent(event({ remote: { id: '77' } })), { status: 'draft' })
    expect(calls[1].url).toBe('https://site.fr/wp-json/tribe/events/v1/events/77')
  })

  it('récupère un événement de The Events Calendar avec ses dates, son lieu et son lien', async () => {
    const { fn } = fakeFetch((c) => {
      if (c.url.endsWith('/tribe/events/v1/events/77'))
        return { json: { id: 77, url: 'u', slug: 'concert', status: 'future', title: 'Concert &amp; bal', description: '<p>x</p>', utc_start_date: '2026-12-20 19:30:00', utc_end_date: '2026-12-20 22:00:00', all_day: false, website: 'https://billets.fr/c', venue: { venue: 'Salle' }, modified_utc: '2026-12-17 10:00:00' } }
    })
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k', events: { mode: 'tec' } }, 'p', { fetch: fn })
    const p = await wp.pull('event', '77')
    expect(p).toMatchObject({ title: 'Concert & bal', status: 'scheduled', event: { startAt: '2026-12-20T19:30:00.000Z', endAt: '2026-12-20T22:00:00.000Z', location: 'Salle', registrationUrl: 'https://billets.fr/c' } })
  })

  it('publie vers un type personnalisé avec la correspondance des champs déclarée', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/wp/v2/events') && c.method === 'POST') return { json: { id: 5, link: 'l', status: 'publish', modified_gmt: '2026-12-17T10:00:00', date_gmt: '2026-12-17T10:00:00', title: { rendered: '' }, content: { rendered: '' } } }
      if (c.url.includes('/wp/v2/events/5?context=edit'))
        return { json: { id: 5, link: 'l', slug: 'concert', status: 'publish', title: { rendered: 'Concert' }, content: { rendered: '' }, meta: { debut: '1797795000', fin: '1797804000', lieu: ['Salle'] } } }
    })
    const events = { mode: 'cpt' as const, restBase: 'events', dateFormat: 'unix' as const, meta: { startAt: 'debut', endAt: 'fin', location: 'lieu' } }
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k', events }, 'p', { fetch: fn })
    await wp.push(outEvent(event()), { status: 'published' })
    expect(calls[0].body).toMatchObject({ title: 'Concert', status: 'publish', meta: { debut: 1797795000, fin: 1797804000, lieu: 'Salle des fêtes' } })
    const p = await wp.pull('event', '5')
    expect(p.event).toMatchObject({ startAt: '2026-12-20T19:30:00.000Z', endAt: '2026-12-20T22:00:00.000Z', location: 'Salle' })
  })

  it('reprend l’ancien réglage « base REST des événements »', async () => {
    const { fn, calls } = fakeFetch(() => ({ json: { id: 1, link: 'l', status: 'draft', modified_gmt: 'x', date_gmt: 'x', title: { rendered: '' }, content: { rendered: '' } } }))
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k', eventsRestBase: 'agenda' }, 'p', { fetch: fn })
    await wp.push(outEvent(event()), { status: 'draft' })
    expect(calls[0].url).toBe('https://site.fr/wp-json/wp/v2/agenda')
  })
})
