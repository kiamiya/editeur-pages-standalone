import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { stat, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { ProjectStore } from '../src/main/project/store'
import { MediaLibrary, focalCrop, MediaError } from '../src/main/media/library'
import { ConsentManager } from '../src/main/consent'
import { LocalScheduler } from '../src/main/scheduler'
import { SecretVault } from '../src/main/secrets'
import { article, makePng, tempDir } from './helpers'

describe('dossier de projet', () => {
  it('garde les 10 dernières versions et restaure en conservant le lien distant', async () => {
    const s = await ProjectStore.create(await tempDir(), 'Test')
    let c: import('../src/shared/model').Content = article()
    for (let i = 1; i <= 12; i++) c = await s.saveContent({ ...c, title: `v${i}` }, { label: `n${i}` })
    const versions = await s.listVersions(c.id)
    expect(versions).toHaveLength(10)
    expect(versions[0].title).toBe('v12')
    expect(versions[9].title).toBe('v3')
    await s.saveContent({ ...c, remote: { id: '42', modifiedAt: 'x' } }, { skipVersion: true })
    const restored = await s.restoreVersion(c.id, versions[5].file)
    expect(restored.title).toBe('v7')
    expect(restored.remote?.id).toBe('42')
  })

  it('l’enregistrement automatique ne crée pas de version', async () => {
    const s = await ProjectStore.create(await tempDir(), 'Test')
    await s.saveContent(article(), { skipVersion: true })
    expect(await s.listVersions('c_test1')).toEqual([])
  })

  it('explique pourquoi un dossier ne peut pas être créé ou ouvert comme projet', async () => {
    const dir = await tempDir()
    await expect(ProjectStore.open(dir)).rejects.toThrow('ne contient pas de projet')
    await ProjectStore.create(dir, 'Test')
    await expect(ProjectStore.create(dir, 'Autre')).rejects.toThrow('contient déjà un projet')
    expect((await (await ProjectStore.open(dir)).getConfig()).name).toBe('Test')
  })

  it('refuse les identifiants dangereux', async () => {
    const s = await ProjectStore.create(await tempDir(), 'Test')
    await expect(s.getContent('../projet')).rejects.toThrow('Identifiant invalide')
  })

  it('ne stocke jamais de secret dans projet.json', async () => {
    const s = await ProjectStore.create(await tempDir(), 'Test')
    const cfg = await s.getConfig()
    cfg.sites.push({ id: 's1', name: 'WP', baseUrl: 'https://x', connector: 'wordpress', output: 'html', settings: { username: 'kia', password: 'oups', apiToken: 't' } })
    await s.saveConfig(cfg)
    expect((await s.getConfig()).sites[0].settings).toEqual({ username: 'kia' })
  })

  it('fusionne deux tags et met à jour les contenus', async () => {
    const s = await ProjectStore.create(await tempDir(), 'Test')
    await s.saveTaxonomy({ id: 't1', kind: 'tag', name: 'Événement', slug: 'evenement' })
    await s.saveTaxonomy({ id: 't2', kind: 'tag', name: 'Evenements', slug: 'evenements' })
    await expect(s.saveTaxonomy({ id: 't3', kind: 'tag', name: 'événement', slug: '' })).rejects.toThrow('existe déjà')
    await s.saveContent(article({ tagIds: ['t2', 't1'] }))
    await s.mergeTaxonomy('t2', 't1')
    expect((await s.getContent('c_test1') as { tagIds: string[] }).tagIds).toEqual(['t1'])
    expect((await s.listTaxonomies()).map((t) => t.id)).toEqual(['t1'])
  })

  it('exporte et réimporte un contenu en .json (partage sans brouillon distant)', async () => {
    const a = await ProjectStore.create(await tempDir(), 'A')
    const b = await ProjectStore.create(await tempDir(), 'B')
    await a.saveContent(article({ title: 'Partagé' }))
    const imported = await b.importContent(await a.exportContent('c_test1'))
    expect(imported.title).toBe('Partagé')
    await expect(b.importContent('{"x":1}')).rejects.toThrow()
  })
})

describe('médiathèque et formats imposés', () => {
  it('importe, déduplique, refuse les formats inconnus', async () => {
    const dir = await tempDir()
    const s = await ProjectStore.create(join(dir, 'p'), 'Test')
    const lib = new MediaLibrary(s)
    const png = await makePng(join(dir, 'photo.png'))
    const m = await lib.import(png, { alt: 'Photo' })
    expect(m.width).toBe(800)
    expect((await lib.import(png)).id).toBe(m.id)
    await expect(lib.import(join(dir, 'x.exe').replace('x.exe', 'photo.png') + '.exe')).rejects.toBeTruthy()
  })

  it('recadre au format en suivant le point focal', async () => {
    const dir = await tempDir()
    const s = await ProjectStore.create(join(dir, 'p'), 'Test')
    const lib = new MediaLibrary(s)
    const m = await lib.import(await makePng(join(dir, 'large.png'), 1600, 900), { alt: 'x' })
    const v = await lib.variant(m.id, { name: 'logo', label: 'Logo', width: 200, height: 200, fit: 'cover', maxKb: 30 })
    const meta = await sharp(v.path).metadata()
    expect([meta.width, meta.height]).toEqual([200, 200])
    expect((await stat(v.path)).size).toBeLessThanOrEqual(30 * 1024)
    // Recalcul quand le point focal change.
    await lib.update(m.id, { focalPoint: { x: 0, y: 0.5 } })
    expect((await lib.get(m.id))!.variants).toEqual({})
  })

  it('calcule une zone de recadrage centrée sur le point focal', () => {
    expect(focalCrop(1600, 900, 200, 200, { x: 0.5, y: 0.5 })).toEqual({ resizeW: 356, resizeH: 200, left: 78, top: 0 })
    expect(focalCrop(1600, 900, 200, 200, { x: 0, y: 0.5 }).left).toBe(0)
    expect(focalCrop(1600, 900, 200, 200, { x: 1, y: 0.5 }).left).toBe(156)
  })

  it('remplace un fichier en gardant son identifiant', async () => {
    const dir = await tempDir()
    const s = await ProjectStore.create(join(dir, 'p'), 'Test')
    const lib = new MediaLibrary(s)
    const m = await lib.import(await makePng(join(dir, 'a.png'), 100, 100), { alt: 'A' })
    const r = await lib.replace(m.id, await makePng(join(dir, 'b.png'), 300, 100))
    expect(r.id).toBe(m.id)
    expect(r.width).toBe(300)
    expect(r.alt).toBe('A')
  })

  it('refuse un fichier de plus de 20 Mo', async () => {
    const dir = await tempDir()
    const s = await ProjectStore.create(join(dir, 'p'), 'Test')
    const big = join(dir, 'gros.pdf')
    await writeFile(big, Buffer.alloc(20 * 1024 * 1024 + 1))
    await expect(new MediaLibrary(s).import(big)).rejects.toThrow(MediaError)
  })
})

describe('autorisation de lecture du site', () => {
  it('demande la première fois, mémorise l’accord, repose la question après un refus', async () => {
    const dir = await tempDir()
    let asked = 0
    let allow = false
    const cm = new ConsentManager(join(dir, 'c.json'), async () => (asked++, { allow }))
    expect(await cm.check('https://site.fr/a', 'import')).toBe(false)
    expect(asked).toBe(1)
    allow = true
    expect(await cm.check('https://site.fr/b', 'pull')).toBe(true)
    expect(asked).toBe(2)
    expect(await cm.check('https://site.fr/c', 'template')).toBe(true)
    expect(await cm.check('https://site.fr/d', 'import')).toBe(true)
    expect(asked).toBe(2)
    expect(Object.keys(await cm.remembered())).toEqual(['https://site.fr'])
    await cm.forget('https://site.fr')
    expect(await cm.check('https://site.fr/e', 'import')).toBe(true)
    expect(asked).toBe(3)
  })

  it('relit les autorisations des versions précédentes, sans garder les refus', async () => {
    const dir = await tempDir()
    await writeFile(join(dir, 'c.json'), JSON.stringify({ 'https://a.fr': 'allow', 'https://b.fr': 'deny' }))
    const cm = new ConsentManager(join(dir, 'c.json'), async () => ({ allow: false }))
    expect(Object.keys(await cm.remembered())).toEqual(['https://a.fr'])
    expect(await cm.check('https://a.fr/x', 'import')).toBe(true)
    expect(await cm.check('https://b.fr/x', 'import')).toBe(false)
  })
})

describe('planificateur local', () => {
  it('publie les contenus échus seulement si le site ne programme pas', async () => {
    const published: string[] = []
    const contents = [
      article({ id: 'a', status: 'scheduled', publishAt: '2026-12-17T09:00:00.000Z' }),
      article({ id: 'b', status: 'scheduled', publishAt: '2026-12-18T09:00:00.000Z' }),
      article({ id: 'c', status: 'published', unpublishAt: '2026-12-17T08:00:00.000Z' })
    ]
    const unpublished: string[] = []
    const sch = new LocalScheduler({
      listContents: async () => contents, siteSchedules: () => false,
      publish: async (id) => void published.push(id), unpublish: async (id) => void unpublished.push(id),
      onError: () => undefined, now: () => new Date('2026-12-17T10:00:00Z')
    })
    expect(await sch.tick()).toEqual(['a', 'c'])
    expect(published).toEqual(['a'])
    expect(unpublished).toEqual(['c'])
  })

  it('ne publie plus rien une fois arrêté (changement de projet pendant une passe)', async () => {
    const published: string[] = []
    const due = (id: string) => ({ ...article(), id, status: 'scheduled' as const, publishAt: '2026-12-17T09:00:00Z' })
    const sch = new LocalScheduler({
      listContents: async () => [due('a'), due('b')], siteSchedules: () => false,
      publish: async (id) => {
        published.push(id)
        sch.stop()
      },
      unpublish: async () => undefined, onError: () => undefined, now: () => new Date('2026-12-17T10:00:00Z')
    })
    expect(await sch.tick()).toEqual(['a'])
    expect(published).toEqual(['a'])
  })
})

describe('coffre des secrets', () => {
  it('chiffre les secrets et refuse si le chiffrement est indisponible', async () => {
    const dir = await tempDir()
    const cipher = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from([...s].reverse().join('')), decryptString: (b: Buffer) => [...b.toString()].reverse().join('') }
    const v = new SecretVault(join(dir, 's.json'), cipher)
    await v.set('k', 'motdepasse')
    expect(await v.get('k')).toBe('motdepasse')
    const off = new SecretVault(join(dir, 's2.json'), { ...cipher, isEncryptionAvailable: () => false })
    await expect(off.set('k', 'x')).rejects.toThrow('Chiffrement indisponible')
  })
})
