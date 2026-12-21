import { describe, expect, it } from 'vitest'
import { ProjectStore } from '../src/main/project/store'
import { fillTemplate, genericTemplate } from '../src/main/preview/template'
import { insertBanner, versionBanner, versionFileName } from '../src/shared/versionExport'
import { article, tempDir } from './helpers'

describe('export des versions en HTML', () => {
  it('lit une version complète (date, libellé, contenu)', async () => {
    const s = await ProjectStore.create(await tempDir(), 'Test')
    const c = await s.saveContent({ ...article(), title: 'Première' }, { label: 'Relecture <client>' })
    const [info] = await s.listVersions(c.id)
    const v = await s.readVersion(c.id, info.file)
    expect(v.content.title).toBe('Première')
    expect(v.label).toBe('Relecture <client>')
    expect(v.savedAt).toBe(info.savedAt)
    await expect(s.readVersion(c.id, '../contenus/x.json')).rejects.toThrow('Version invalide')
  })

  it('propose un nom de fichier daté et lisible', () => {
    const d = new Date(2026, 11, 21, 9, 5)
    expect(versionFileName('mon-article', d.toISOString())).toBe('mon-article_version-2026-12-21_09h05.html')
    expect(versionFileName('', d.toISOString())).toBe('contenu_version-2026-12-21_09h05.html')
  })

  it('ajoute un bandeau de version échappé juste après <body>', () => {
    const page = fillTemplate(genericTemplate({}), 'Titre', '<p>Corps</p>')
    const banner = versionBanner({ savedAt: new Date(2026, 11, 21, 11, 23).toISOString(), label: 'Avant <relecture>', published: true })
    expect(banner).toContain('Version du 21/12/2026 à 11:23')
    expect(banner).toContain('Avant &lt;relecture&gt;')
    expect(banner).toContain('publiée')
    const out = insertBanner(page, banner)
    expect(out).toMatch(/<body[^>]*><div class="ed-version-banner"/)
    expect(out).toContain('<p>Corps</p>')
    expect(insertBanner('<p>x</p>', banner).startsWith(banner)).toBe(true)
  })
})
