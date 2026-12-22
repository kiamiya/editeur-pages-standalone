import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { StaticConnector } from '../src/main/connectors/static'
import type { OutgoingContent } from '../src/main/connectors/types'
import { readPageTags, wordpressPlugin } from '../src/main/analytics/tags'
import { audienceSnippet, audienceTagJs, findTags, normalizeMeasurementId, setAudienceScript, type AudienceTag } from '../src/shared/audienceTag'
import { article, tempDir } from './helpers'

const tag: AudienceTag = { measurementId: 'G-AB12CD34EF', consent: 'banner' }

describe('code de la balise', () => {
  it('produit un script valide et sans fermeture de balise, même avec une adresse piégée', () => {
    for (const consent of ['banner', 'site'] as const) {
      const js = audienceTagJs({ ...tag, consent, privacyUrl: 'https://x.fr/</script><script>alert(1)' })
      expect(() => new Function(js)).not.toThrow()
      expect(js).not.toContain('</script')
    }
    expect(audienceTagJs({ ...tag, privacyUrl: 'javascript:alert(1)' })).not.toContain('javascript:')
    expect(() => audienceTagJs({ ...tag, measurementId: "G-1';alert(1)//" })).toThrow('G-')
    expect(normalizeMeasurementId(' g-ab12cd34ef ')).toBe('G-AB12CD34EF')
  })

  it('se pose une seule fois et se retire sans laisser de trace', () => {
    const page = '<html><head><title>A</title></head><body>$& texte</body></html>'
    const once = setAudienceScript(page, '../a.js', 'G-AAAAAA')
    const twice = setAudienceScript(once, '../a.js', 'G-BBBBBB')
    expect(twice.match(/data-ed-mesure/g)).toHaveLength(1)
    expect(twice).toContain('G-BBBBBB"></script></head>')
    expect(setAudienceScript(twice, '../a.js', undefined)).toBe(page)
  })
})

describe('export statique', () => {
  it('pose la balise sur les nouvelles pages et les pages déjà publiées, puis la retire partout', async () => {
    const outDir = await tempDir()
    const c = new StaticConnector({ outDir }, undefined, { fetch, log: () => undefined } as never, async (o) => `<html><head></head><body>${o.html}</body></html>`)
    const out = (id: string, slug: string) => ({ content: article({ id, slug }), html: `<p>${slug}</p>`, seo: {} }) as unknown as OutgoingContent
    const read = (f: string) => readFile(join(outDir, f), 'utf8')
    await c.push(out('c_1', 'un'), { status: 'published' } as never)
    const original = await read('actualites/un/index.html')
    expect(original).not.toContain('data-ed-mesure')
    // Fichier du site que l'éditeur n'a pas produit : jamais modifié.
    await mkdir(join(outDir, 'perso'), { recursive: true })
    await writeFile(join(outDir, 'perso/index.html'), '<head></head>')

    c.audienceTag = tag
    await c.writeFile('actualites/index.html', '<html><head></head></html>')
    expect(await c.applyAudienceTag()).toBe(2)
    await c.push(out('c_2', 'deux'), { status: 'published' } as never)
    for (const f of ['actualites/un/index.html', 'actualites/deux/index.html', 'actualites/index.html']) {
      const html = await read(f)
      const src = /<script src="([^"]+)" defer data-ed-mesure="G-AB12CD34EF">/.exec(html)![1]
      expect(join(dirname(f), src)).toBe(join('assets', 'mesure-audience.js'))
      expect(html.match(/data-ed-mesure/g)).toHaveLength(1)
    }
    expect(await read('assets/mesure-audience.js')).toContain('G-AB12CD34EF')
    expect(await read('perso/index.html')).toBe('<head></head>')

    c.audienceTag = undefined
    expect(await c.applyAudienceTag()).toBe(3)
    expect(await read('actualites/un/index.html')).toBe(original)
    await expect(read('assets/mesure-audience.js')).rejects.toThrow()
  })
})

describe('extension WordPress', () => {
  it('est une archive lisible contenant le code de la balise', async () => {
    const dir = await tempDir()
    const file = join(dir, 'e.zip')
    await writeFile(file, wordpressPlugin(tag))
    // Lecture directe de l'en-tête local : données non compressées.
    const b = await readFile(file)
    const nameLen = b.readUInt16LE(26)
    const size = b.readUInt32LE(18)
    expect(b.subarray(30, 30 + nameLen).toString()).toBe('mesure-audience-editeur/mesure-audience-editeur.php')
    const php = b.subarray(30 + nameLen, 30 + nameLen + size).toString()
    const literal = /"\\n" \. '([\s\S]*)' \. "<\/script>/.exec(php)![1]
    expect(literal.replace(/\\(['\\])/g, '$1')).toBe(audienceTagJs(tag))
    // Vérification par un vrai outil d'archive quand le poste en a un.
    try {
      execFileSync('unzip', ['-v'], { stdio: 'ignore' })
    } catch {
      return
    }
    expect(execFileSync('unzip', ['-t', file]).toString()).toContain('No errors')
  })
})

describe('lecture des balises du site', () => {
  it('reconnaît les balises et celle de l’éditeur', () => {
    const html = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-ZZ99YY88XX"></script><script>gtag('config','G-ZZ99YY88XX');ga('create','UA-12345-1')</script><script src="//cdn.x/matomo.js"></script><p>Référence G-ABCDEFGH</p>`
    expect(findTags(html)).toEqual({ ga4: ['G-ZZ99YY88XX'], gtm: [], ua: ['UA-12345-1'], others: ['Matomo'], byEditor: false })
    expect(findTags(audienceSnippet(tag))).toMatchObject({ ga4: [tag.measurementId], byEditor: true })
    expect(findTags(setAudienceScript('<head></head>', 'a.js', tag.measurementId))).toMatchObject({ ga4: [tag.measurementId], byEditor: true })
  })

  it('cherche aussi dans le conteneur Google Tag Manager, et signale un site en erreur', async () => {
    const f = (async (u: string) => (u.includes('gtm.js?id=GTM-ABC123') ? new Response('{"vtp_tagId":"G-DANSGTM1"}') : u.endsWith('/ko') ? new Response('', { status: 500 }) : new Response("(…,'GTM-ABC123')"))) as unknown as typeof fetch
    expect(await readPageTags('https://site.fr/', f, 'x')).toMatchObject({ gtm: ['GTM-ABC123'], ga4: ['G-DANSGTM1'] })
    await expect(readPageTags('https://site.fr/ko', f, 'x')).rejects.toThrow('erreur 500')
  })
})
