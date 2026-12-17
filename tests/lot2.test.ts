// Lot 2 : formulaires (B07), sections et menu (B05), page d'accueil (B10).
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { newField, newForm, renderForm, validateForm, type FormDefinition } from '../src/shared/forms'
import { renderBlocks, validateContent, RUNTIME_JS, type RenderContext } from '../src/shared/blocks'
import { buildMenuTree, descendantIds, movePage, nextMenuOrder } from '../src/shared/menu'
import { createHomeBlocks, newHomePage } from '../src/shared/home'
import type { Page } from '../src/shared/model'
import { ProjectStore } from '../src/main/project/store'
import { MediaLibrary } from '../src/main/media/library'
import { Publisher, collectMediaUses } from '../src/main/publish'
import { WordPressConnector } from '../src/main/connectors/wordpress'
import { RestConnector, type RestSettings } from '../src/main/connectors/rest'
import { StaticConnector } from '../src/main/connectors/static'
import type { OutgoingContent } from '../src/main/connectors/types'
import { article, fakeFetch, tempDir } from './helpers'

const form = (patch: Partial<FormDefinition> = {}): FormDefinition => ({
  ...newForm('Contact'),
  id: 'form_1',
  recipient: 'contact@exemple.fr',
  action: 'https://site.fr/formulaires/envoi',
  ...patch
})

const noMedia: RenderContext = { resolveMedia: () => undefined }

function page(id: string, patch: Partial<Page> = {}): Page {
  const now = new Date().toISOString()
  return { id, type: 'page', title: id, slug: id, locale: 'fr', translations: {}, status: 'published', seo: {}, createdAt: now, updatedAt: now, blocks: [], ...patch }
}

describe('formulaires (B07)', () => {
  it('produit un formulaire accessible avec anti-robot invisible, sans exposer l’adresse destinataire', () => {
    const f = form({ fields: [...form().fields, { ...newField('select', 'Sujet'), name: 'sujet', options: ['Devis', 'Autre <b>'] }, { ...newField('checkbox', 'J’accepte'), name: 'accord', required: true, options: [] }] })
    const html = renderForm(f)
    expect(html).toContain('action="https://site.fr/formulaires/envoi" method="post"')
    expect(html).toContain('<input type="hidden" name="_ed_form" value="contact">')
    expect(html).toContain('name="_ed_site" tabindex="-1"')
    expect(html).toContain('<div class="ed-form__hp" aria-hidden="true">')
    expect(html).toContain('data-min-delay="3"')
    expect(html).toContain('<label for="ed-form-contact-email">E-mail <span class="ed-form__req" aria-hidden="true">*</span></label>')
    expect(html).toContain('type="email" id="ed-form-contact-email" name="email" autocomplete="email" required')
    expect(html).toContain('<option value="Autre &lt;b&gt;">Autre &lt;b&gt;</option>')
    expect(html).toContain('type="checkbox" id="ed-form-contact-accord" name="accord" value="oui" required')
    expect(html).not.toContain('contact@exemple.fr')
    expect(html).not.toMatch(/type="file"/)
  })

  it('signale les réglages manquants ou invalides', () => {
    expect(validateForm(form()).filter((i) => i.level === 'error')).toEqual([])
    const bad = form({ recipient: 'pas-une-adresse', action: 'http://site.fr/x', fields: [{ ...newField('text', ''), name: 'nom' }, { ...newField('select', 'Liste'), name: 'nom', options: [' '] }] })
    const msgs = validateForm(bad).map((i) => i.message).join('\n')
    expect(msgs).toMatch(/destinataire invalide/)
    expect(msgs).toMatch(/https:\/\//)
    expect(msgs).toMatch(/n’a pas de libellé/)
    expect(msgs).toMatch(/même nom technique « nom »/)
    expect(msgs).toMatch(/aucun choix/)
    expect(validateForm(form({ fields: [{ ...newField('text', 'X'), name: '_ed_t' }] })).some((i) => /Nom technique invalide/.test(i.message))).toBe(true)
  })

  it('le bloc « Formulaire » est rendu et contrôlé avant publication', () => {
    const f = form()
    const ctx: RenderContext = { ...noMedia, resolveForm: (id) => (id === f.id ? f : undefined) }
    const c = article({ categoryIds: ['x'], blocks: [{ id: 'b1', type: 'form', props: { formId: f.id } }] })
    expect(renderBlocks(c.blocks, ctx)).toContain('class="ed-form"')
    expect(validateContent(c, ctx)).toEqual([])
    const missing = article({ categoryIds: ['x'], blocks: [{ id: 'b1', type: 'form', props: { formId: '' } }, { id: 'b2', type: 'form', props: { formId: 'autre' } }] })
    expect(validateContent(missing, ctx).map((i) => i.message)).toEqual(['Formulaire non choisi.', 'Formulaire introuvable : il a peut-être été supprimé.'])
    const incomplete: RenderContext = { ...noMedia, resolveForm: () => form({ recipient: '' }) }
    expect(validateContent(c, incomplete)[0].message).toMatch(/incomplet.*adresse e-mail/)
    expect(RUNTIME_JS).toContain('_ed_t')
  })

  it('stocke les formulaires dans le projet et repère les contenus qui les utilisent', async () => {
    const store = await ProjectStore.create(await tempDir(), 'T')
    const f = await store.saveForm(form({ slug: '' }))
    expect(f.slug).toBe('contact')
    await expect(store.saveForm(form({ id: 'form_2' }))).rejects.toThrow(/déjà l’identifiant « contact »/)
    await store.saveContent(article({ blocks: [{ id: 'c', type: 'columns', props: { count: 2 }, children: [{ id: 's', type: 'section', props: {}, children: [{ id: 'b', type: 'form', props: { formId: f.id } }] }] }] }))
    expect((await store.contentsUsingForm(f.id)).map((c) => c.id)).toEqual(['c_test1'])
    await store.deleteForm(f.id)
    expect(await store.listForms()).toEqual([])
  })

  it('publie le formulaire dans la page et sa définition complète en sortie « blocs »', async () => {
    const dir = await tempDir()
    const store = await ProjectStore.create(join(dir, 'p'), 'T')
    const lib = new MediaLibrary(store)
    const f = await store.saveForm(form())
    await store.saveContent(page('c_contact', { status: 'draft', blocks: [{ id: 'b1', type: 'form', props: { formId: f.id } }] }))
    const { fn, calls } = fakeFetch((c) => (c.url.endsWith('/pages') ? { json: { id: 'p1', url: 'https://site.fr/contact' } } : undefined))
    const settings: RestSettings = {
      baseUrl: 'https://site.fr/api', auth: { type: 'bearer' }, routes: { page: { create: 'POST /pages' } },
      fieldMap: { title: 'title', html: 'html', blocks: 'blocks' }, response: { id: 'id', url: 'url' }, remoteDrafts: false, scheduling: false
    }
    const rest = new RestConnector(settings, 'jeton', { fetch: fn })
    const site = { id: 's', name: 'API', baseUrl: 'https://site.fr', connector: 'rest' as const, output: 'blocks' as const, settings: {} }
    const r = await new Publisher(store, lib, site, rest).publish({ contentId: 'c_contact', status: 'published' })
    expect(r.kind).toBe('published')
    const body = calls[0].body as { blocks: { props: { form: { recipient: string; fields: unknown[] } } }[] }
    expect(body.blocks[0].props.form.recipient).toBe('contact@exemple.fr')
    expect(body.blocks[0].props.form.fields).toHaveLength(4)
  })
})

describe('sections et menu (B05)', () => {
  const pages = [
    page('a', { title: 'Formations', menu: { show: true, order: 2 } }),
    page('b', { title: 'À propos', menu: { show: true, order: 1 } }),
    page('a1', { title: 'Tarifs', parentId: 'a', menu: { show: true, order: 2, label: 'Nos tarifs' } }),
    page('a2', { title: 'Calendrier', parentId: 'a', menu: { show: true, order: 1 } }),
    page('cache', { title: 'Masquée', parentId: 'b', menu: { show: false } }),
    page('petite', { title: 'Sous masquée', parentId: 'cache', menu: { show: true, order: 1 } })
  ]

  it('construit le menu dans l’ordre, avec libellés et remontée sous l’ancêtre affiché', () => {
    const tree = buildMenuTree(pages)
    const flat = (nodes: typeof tree): unknown[] => nodes.map((n) => [n.label, flat(n.children)])
    expect(flat(tree)).toEqual([
      ['À propos', [['Sous masquée', []]]],
      ['Formations', [['Calendrier', []], ['Nos tarifs', []]]]
    ])
  })

  it('empêche les boucles de pages parentes et réordonne les sœurs', () => {
    expect([...descendantIds(pages, 'b')].sort()).toEqual(['b', 'cache', 'petite'])
    expect(nextMenuOrder(pages, 'a')).toBe(3)
    const changed = movePage(pages, 'a2', 1)
    expect(changed.map((p) => [p.id, p.menu?.order])).toEqual([
      ['a1', 1],
      ['a2', 2]
    ])
    expect(validateContent(page('x', { parentId: 'x' }), noMedia)[0].message).toMatch(/sa propre page parente/)
  })

  it('WordPress : envoie l’ordre de la page et tient le menu à jour sans toucher aux liens manuels', async () => {
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.includes('/menu-items?menus=3'))
        return {
          json: [
            { id: 70, title: { rendered: 'Formations', raw: 'Formations' }, object: 'page', object_id: 10, parent: 0, menu_order: 1 },
            { id: 71, title: { rendered: 'Ancienne' }, object: 'page', object_id: 99, parent: 0, menu_order: 2 },
            { id: 72, title: { rendered: 'Lien manuel' }, object: 'custom', object_id: 0, parent: 0, menu_order: 3 }
          ],
          headers: { 'X-WP-TotalPages': '1' }
        }
      if (c.url.endsWith('/menu-items') && c.method === 'POST') return { json: { id: 80 } }
      if (/\/menu-items\/\d+/.test(c.url)) return { json: { id: Number(c.url.match(/menu-items\/(\d+)/)![1]) } }
      if (c.url.endsWith('/pages') && c.method === 'POST') return { json: { id: 10, link: 'l', modified_gmt: '2026-12-17T10:00:00', date_gmt: '2026-12-17T10:00:00' } }
    })
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k', menuId: '3' }, 'p', { fetch: fn })
    const out: OutgoingContent = { content: page('a'), html: '', blocksJson: [], output: 'html', remoteCategoryIds: [], remoteTagIds: [], menu: { show: true, label: 'Formations', order: 4 }, seo: { title: '', description: '' } }
    await wp.push(out, { status: 'published' })
    expect(calls[0].body).toMatchObject({ menu_order: 4 })

    calls.length = 0
    const msg = await wp.syncMenu(
      [
        { localId: 'a', remoteId: '10', label: 'Formations', children: [{ localId: 'a1', remoteId: '11', label: 'Tarifs', children: [] }, { localId: 'a2', label: 'Brouillon', children: [] }] }
      ],
      ['10', '11', '99']
    )
    const writes = calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url.replace('https://site.fr/wp-json/wp/v2', '')}`)
    expect(writes).toEqual(['POST /menu-items', 'DELETE /menu-items/71?force=true'])
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ title: 'Tarifs', object: 'page', object_id: 11, parent: 70, menu_order: 2, menus: 3 })
    expect(msg).toMatch(/1 entrée\(s\) ajoutée\(s\), 0 modifiée\(s\), 1 retirée\(s\).*1 page\(s\) non publiée/)
  })

  it('export statique : écrit menu.json et menu.html', async () => {
    const dir = await tempDir()
    const st = new StaticConnector({ outDir: dir }, undefined, { fetch: fetch }, async (o) => o.html)
    await st.syncMenu([{ localId: 'a', remoteId: 'a', label: 'Formations & co', url: 'https://site.fr/formations/', children: [] }])
    expect(JSON.parse(await readFile(join(dir, 'menu.json'), 'utf8'))).toEqual([{ label: 'Formations & co', url: 'https://site.fr/formations/', children: [] }])
    expect(await readFile(join(dir, 'menu.html'), 'utf8')).toContain('<a href="https://site.fr/formations/">Formations &amp; co</a>')
  })
})

describe('page d’accueil (B10)', () => {
  it('se compose de zones fixes rendues en sections nommées, boutons vides masqués', () => {
    const html = renderBlocks(createHomeBlocks(), noMedia)
    expect(html).toContain('<section class="ed-section ed-home-bandeau" data-zone="bandeau">')
    expect(html).toContain('ed-home-mises-en-avant')
    expect(html).toContain('ed-home-medias')
    expect(html).not.toContain('ed-btn')
    const issues = validateContent(newHomePage('fr'), noMedia)
    // Images des encarts à choisir ; pas d'erreur pour les boutons facultatifs.
    expect(issues.filter((i) => i.level === 'error').map((i) => i.message)).toEqual(['Image non choisie.', 'Image non choisie.', 'Image non choisie.'])
    expect(issues.some((i) => /Carrousel vide/.test(i.message))).toBe(true)
  })

  it('utilise le format « bandeau » pour les images du bandeau', () => {
    const home = newHomePage('fr')
    const hero = home.blocks[0].children![0]
    if (hero.type !== 'carousel') throw new Error('bandeau attendu')
    hero.props.items = [{ kind: 'image', mediaId: 'm1' }]
    expect(collectMediaUses(home)).toContainEqual({ mediaId: 'm1', format: 'bandeau' })
  })

  it('WordPress : désigne la page comme page d’accueil, sans bloquer si le droit manque', async () => {
    const logs: string[] = []
    let allowed = true
    const { fn, calls } = fakeFetch((c) => {
      if (c.url.endsWith('/pages')) return { json: { id: 5, link: 'https://site.fr/', modified_gmt: '2026-12-17T10:00:00', date_gmt: '2026-12-17T10:00:00' } }
      if (c.url.endsWith('/settings')) return allowed ? { json: {} } : { status: 403, json: { message: 'Interdit' } }
    })
    const wp = new WordPressConnector({ baseUrl: 'https://site.fr', username: 'k' }, 'p', { fetch: fn, log: (m) => logs.push(m) })
    const out: OutgoingContent = { content: newHomePage('fr'), html: '', blocksJson: [], output: 'html', remoteCategoryIds: [], remoteTagIds: [], isHome: true, seo: { title: '', description: '' } }
    await wp.push(out, { status: 'published' })
    expect(calls[1].body).toEqual({ show_on_front: 'page', page_on_front: 5 })
    allowed = false
    await expect(wp.push(out, { status: 'published' })).resolves.toMatchObject({ id: '5' })
    expect(logs[0]).toMatch(/non désignée comme page d’accueil/)
    calls.length = 0
    await wp.push(out, { status: 'draft' })
    expect(calls.some((c) => c.url.endsWith('/settings'))).toBe(false)
  })

  it('export statique : la page d’accueil est écrite à la racine', async () => {
    const dir = await tempDir()
    const st = new StaticConnector({ outDir: dir, publicBaseUrl: 'https://site.fr' }, undefined, { fetch: fetch }, async (o) => `<html>${o.content.title}</html>`)
    const ref = await st.push({ content: newHomePage('fr'), html: '', blocksJson: [], output: 'html', remoteCategoryIds: [], remoteTagIds: [], isHome: true, seo: { title: '', description: '' } }, { status: 'published' })
    expect(ref.url).toBe('https://site.fr/')
    expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe('<html>Accueil</html>')
  })

  it('la duplication de la page d’accueil donne une page ordinaire', async () => {
    const dir = await tempDir()
    const store = await ProjectStore.create(join(dir, 'p'), 'T')
    const home = await store.saveContent(newHomePage('fr'))
    const copy = await store.duplicateContent(home.id)
    expect(copy.type === 'page' && copy.home).toBeFalsy()
  })
})
