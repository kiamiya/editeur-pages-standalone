import { describe, expect, it } from 'vitest'
import { collectMediaIds, parseVideoUrl, renderBlocks, validateContent, type RenderContext } from '../src/shared/blocks'
import type { Block } from '../src/shared/model'
import { eventsToIcs } from '../src/shared/ics'
import { safeUrl, slugify, stableHash, suggestDescription } from '../src/shared/util'
import { article } from './helpers'

const ctx: RenderContext = {
  resolveMedia: (id, format) =>
    id === 'm1' ? { src: `/img/m1${format ? '-' + format : ''}.jpg`, alt: 'Un chat', width: 400, height: 300, name: 'chat.jpg', size: 12345, mime: 'image/jpeg' }
    : id === 'm2' ? { src: '/img/m2.jpg', alt: '', name: 'sans-alt.jpg', size: 1, mime: 'image/jpeg' }
    : id === 'd1' ? { src: '/docs/rapport.pdf', alt: '', name: 'rapport.pdf', size: 2 * 1024 * 1024, mime: 'application/pdf' }
    : undefined
}

describe('rendu des blocs', () => {
  it('échappe le texte et produit du HTML sémantique', () => {
    const html = renderBlocks([
      { id: 'a', type: 'heading', props: { level: 2, text: '<script>x</script>' } },
      { id: 'b', type: 'quote', props: { text: 'Citation', author: 'Ada', role: 'Ingénieure' } },
      { id: 'c', type: 'cta', props: { label: 'Go', href: 'javascript:alert(1)', style: 'primary' } }
    ], ctx)
    expect(html).toContain('<h2>&lt;script&gt;x&lt;/script&gt;</h2>')
    expect(html).toContain('<blockquote><p>Citation</p></blockquote><figcaption>Ada, Ingénieure</figcaption>')
    expect(html).toContain('href="#"')
  })

  it('rend une image au format demandé avec son texte alternatif', () => {
    const html = renderBlocks([{ id: 'i', type: 'image', props: { mediaId: 'm1', align: 'left', format: 'vignette', caption: 'Légende' } }], ctx)
    expect(html).toContain('src="/img/m1-vignette.jpg"')
    expect(html).toContain('alt="Un chat"')
    expect(html).toContain('ed-align-left')
  })

  it('charge les vidéos au clic, sans iframe dans la page', () => {
    const html = renderBlocks([{ id: 'v', type: 'embed', props: { url: 'https://youtu.be/dQw4w9WgXcQ' } }], ctx)
    expect(html).not.toContain('<iframe')
    expect(html).toContain('data-embed="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1"')
    expect(html).toContain('href="https://youtu.be/dQw4w9WgXcQ"')
  })

  it('reconnaît YouTube et Vimeo, refuse le reste', () => {
    expect(parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10')?.id).toBe('dQw4w9WgXcQ')
    expect(parseVideoUrl('https://vimeo.com/76979871')?.provider).toBe('vimeo')
    expect(parseVideoUrl('https://www.dailymotion.com/video/x7')).toBeUndefined()
  })

  it('affiche nom et poids des documents', () => {
    const html = renderBlocks([{ id: 'f', type: 'file', props: { mediaId: 'd1' } }], ctx)
    expect(html).toContain('(PDF, 2,0 Mo)')
  })

  it('rend les colonnes et collecte les médias imbriqués', () => {
    const blocks: Block[] = [{
      id: 'col', type: 'columns', props: { count: 2 }, children: [
        { id: 's1', type: 'section', props: {}, children: [{ id: 'i', type: 'image', props: { mediaId: 'm1' } }] },
        { id: 's2', type: 'section', props: {}, children: [{ id: 'g', type: 'gallery', props: { mediaIds: ['m2'], columns: 2 } }] }
      ]
    }]
    expect(renderBlocks(blocks, ctx)).toContain('ed-columns ed-cols-2')
    expect([...collectMediaIds(blocks)].sort()).toEqual(['m1', 'm2'])
  })
})

describe('contrôles avant publication', () => {
  it('impose le texte alternatif et signale les niveaux de titre sautés', () => {
    const issues = validateContent(article({
      blocks: [
        { id: 'h', type: 'heading', props: { level: 4, text: 'Trop bas' } },
        { id: 'i', type: 'image', props: { mediaId: 'm2' } },
        { id: 'v', type: 'embed', props: { url: 'https://example.com/video' } }
      ]
    }), ctx)
    expect(issues.find((i) => i.blockId === 'i')?.level).toBe('error')
    expect(issues.find((i) => i.blockId === 'h')?.level).toBe('warning')
    expect(issues.find((i) => i.blockId === 'v')?.level).toBe('error')
  })

  it('accepte un texte alternatif saisi dans le bloc', () => {
    const issues = validateContent(article({ categoryIds: ['c'], blocks: [{ id: 'i', type: 'image', props: { mediaId: 'm2', alt: 'Description' } }] }), ctx)
    expect(issues.filter((i) => i.level === 'error')).toEqual([])
  })
})

describe('utilitaires', () => {
  it('slugify gère les accents et ligatures', () => {
    expect(slugify('Œuvres d’été : à découvrir !')).toBe('oeuvres-d-ete-a-decouvrir')
  })
  it('suggestDescription coupe au mot', () => {
    const d = suggestDescription('mot '.repeat(80))
    expect(d.length).toBeLessThanOrEqual(155)
    expect(d.endsWith('…')).toBe(true)
  })
  it('stableHash ne dépend pas de l’ordre des clés', () => {
    expect(stableHash({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(stableHash({ b: [1, { d: 3, c: 2 }], a: 1 }))
  })
  it('safeUrl', () => {
    expect(safeUrl('mailto:a@b.fr')).toBe('mailto:a@b.fr')
    expect(safeUrl('data:text/html,x')).toBe('#')
  })
})

describe('export .ics', () => {
  it('produit un VCALENDAR valide avec journée entière exclusive', () => {
    const ics = eventsToIcs([{
      id: 'e1', type: 'event', title: 'Portes ouvertes, édition 2027', slug: 'po', locale: 'fr', translations: {}, status: 'published', seo: {},
      createdAt: '', updatedAt: '', startAt: '2027-03-10T00:00:00', endAt: '2027-03-10T00:00:00', allDay: true, location: 'Paris; salle B', categoryIds: [], blocks: []
    }])
    expect(ics).toContain('BEGIN:VCALENDAR\r\n')
    expect(ics).toContain('DTSTART;VALUE=DATE:20270310')
    expect(ics).toContain('DTEND;VALUE=DATE:20270311')
    expect(ics).toContain('SUMMARY:Portes ouvertes\\, édition 2027')
    expect(ics).toContain('LOCATION:Paris\\; salle B')
  })
})
