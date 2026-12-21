// Outils proposés à une IA par le serveur MCP de l'éditeur.
// L'IA lit et rédige dans le dossier de projet comme l'utilisateur : chaque modification crée une version
// (les 10 dernières sont gardées) et l'écran se met à jour. Publier sur le site demande l'accord de
// l'utilisateur dans l'application, à chaque fois.

import * as z from 'zod'
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import type { Article, Content, ContentStatus, ContentType, EventContent, Page, Seo, Taxonomy } from '@shared/model'
import type { CapabilitiesDto, PublishResultDto } from '@shared/api'
import { renderBlocks, validateContent } from '@shared/blocks'
import { isHome } from '@shared/home'
import { newId, slugify, stripHtml } from '@shared/util'
import type { ProjectStore } from '../project/store'
import type { MediaLibrary } from '../media/library'
import { localRenderContext } from '../publish'
import { BlockInputError, blockCatalog, blockInput, normalizeBlocks, sameStructure } from './blocks'

export const MCP_SERVER_NAME = 'editeur-pages'

export interface McpDeps {
  /** Projet ouvert dans l'application ; lève une erreur si aucun. */
  project(): { store: ProjectStore; library: MediaLibrary }
  /** Site cible actif et ses capacités, ou null. */
  site(): Promise<{ name: string; baseUrl: string; tool: string; capabilities: CapabilitiesDto | null } | null>
  publish(req: { contentId: string; status: 'draft' | 'scheduled' | 'published'; publishAt?: string }): Promise<PublishResultDto>
  /** Demande l'accord de l'utilisateur dans l'application. */
  confirm(q: { message: string; detail: string }): Promise<boolean>
  /** Prévient l'écran qu'un élément a changé. */
  changed(what: 'contents' | 'taxonomies' | 'media', id?: string): void
  version: string
}

const TYPES = ['article', 'page', 'event'] as const
const STATUSES = ['draft', 'scheduled', 'published', 'archived'] as const
const iso = z.iso.datetime({ offset: true, local: false })

const seoInput = z.object({ title: z.string().optional(), description: z.string().optional(), shareImageId: z.string().optional() })

/** Champs modifiables d'un contenu. Mêmes noms que dans le dossier de projet (lire_contenu). */
const contentFields = {
  title: z.string().optional().describe('Titre (niveau 1).'),
  slug: z.string().optional().describe('Adresse courte ; déduite du titre si absente à la création.'),
  blocks: z.array(blockInput).optional().describe('Corps du contenu : remplace TOUTE la liste. Voir catalogue_blocs.'),
  seo: seoInput.optional().describe('Titre et description pour les moteurs de recherche ; shareImageId = image de partage.'),
  excerpt: z.string().optional().describe('Actualité : chapeau / résumé.'),
  coverMediaId: z.string().nullable().optional().describe('Actualité : image de une (id de média), null pour la retirer.'),
  categoryIds: z.array(z.string()).optional().describe('Actualité ou événement : catégories (la première est la principale).'),
  tagIds: z.array(z.string()).optional().describe('Actualité : tags.'),
  keywords: z.array(z.string()).optional().describe('Actualité : mots-clés.'),
  startAt: iso.optional().describe('Événement : début (ISO 8601 avec fuseau).'),
  endAt: iso.optional().describe('Événement : fin (ISO 8601 avec fuseau).'),
  allDay: z.boolean().optional().describe('Événement : journée entière.'),
  location: z.string().optional().describe('Événement : lieu.'),
  registrationUrl: z.string().optional().describe('Événement : lien d’inscription.'),
  parentId: z.string().nullable().optional().describe('Page : page parente (id), null pour la mettre à la racine.')
}
type Fields = { [K in keyof typeof contentFields]?: z.infer<(typeof contentFields)[K]> }

const json = (data: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] })
const fail = (message: string): CallToolResult => ({ content: [{ type: 'text', text: message }], isError: true })

/** Erreurs attendues (contenu introuvable, bloc invalide…) : renvoyées à l'IA comme résultat en erreur, lisible. */
async function guard(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn()
  } catch (e) {
    const err = e as NodeJS.ErrnoException
    if (err.code === 'ENOENT') return fail('Élément introuvable : vérifiez l’identifiant (lister_contenus, lister_medias…).')
    return fail(err.message)
  }
}

function summary(c: Content) {
  return { id: c.id, type: c.type, title: c.title, slug: c.slug, locale: c.locale, status: c.status, publishAt: c.publishAt, updatedAt: c.updatedAt, url: c.remote?.url, home: isHome(c) || undefined }
}

/** Applique les champs reçus à un contenu, avec contrôles. */
async function applyFields(c: Content, f: Fields, store: ProjectStore, library: MediaLibrary): Promise<Content> {
  const next = structuredClone(c) as Content & Record<string, unknown>
  const notFor = (field: string, types: ContentType[]) => {
    if (!types.includes(c.type)) throw new BlockInputError(`« ${field} » ne s’applique pas à un contenu de type ${c.type}.`)
  }
  if (f.title !== undefined) next.title = f.title.trim()
  if (f.slug !== undefined) next.slug = slugify(f.slug)
  if (f.blocks !== undefined) {
    const blocks = normalizeBlocks(f.blocks)
    if (isHome(c) && !sameStructure(c.blocks, blocks))
      throw new BlockInputError('Page d’accueil : ses zones sont fixes. Gardez les mêmes blocs (mêmes id et types, même ordre) et ne changez que textes et médias.')
    next.blocks = blocks
  }
  if (f.seo !== undefined) next.seo = { ...c.seo, ...f.seo } as Seo
  const media = new Set((await library.list()).map((m) => m.id))
  const tax = await store.listTaxonomies()
  const checkTax = (ids: string[], kind: Taxonomy['kind']) => {
    for (const id of ids) if (!tax.some((t) => t.id === id && t.kind === kind)) throw new BlockInputError(`${kind === 'category' ? 'Catégorie' : 'Tag'} inconnu : ${id} (voir lister_taxonomies).`)
    return [...new Set(ids)]
  }
  if (f.excerpt !== undefined) {
    notFor('excerpt', ['article'])
    next.excerpt = f.excerpt
  }
  if (f.coverMediaId !== undefined) {
    notFor('coverMediaId', ['article'])
    if (f.coverMediaId && !media.has(f.coverMediaId)) throw new BlockInputError(`Média inconnu : ${f.coverMediaId}.`)
    next.coverMediaId = f.coverMediaId ?? undefined
  }
  if (f.categoryIds !== undefined) {
    notFor('categoryIds', ['article', 'event'])
    next.categoryIds = checkTax(f.categoryIds, 'category')
  }
  if (f.tagIds !== undefined) {
    notFor('tagIds', ['article'])
    next.tagIds = checkTax(f.tagIds, 'tag')
  }
  if (f.keywords !== undefined) {
    notFor('keywords', ['article'])
    next.keywords = f.keywords
  }
  for (const k of ['startAt', 'endAt', 'allDay', 'location', 'registrationUrl'] as const) {
    if (f[k] === undefined) continue
    notFor(k, ['event'])
    next[k] = k === 'startAt' || k === 'endAt' ? new Date(f[k] as string).toISOString() : f[k]
  }
  if (f.parentId !== undefined) {
    notFor('parentId', ['page'])
    if (f.parentId) {
      const parent = await store.getContent(f.parentId).catch(() => undefined)
      if (!parent || parent.type !== 'page') throw new BlockInputError(`Page parente inconnue : ${f.parentId}.`)
    }
    next.parentId = f.parentId ?? undefined
  }
  if (f.seo?.shareImageId && !media.has(f.seo.shareImageId)) throw new BlockInputError(`Média inconnu : ${f.seo.shareImageId}.`)
  return next
}

function newContent(type: ContentType, locale: string): Content {
  const now = new Date().toISOString()
  const common = { id: newId('c'), title: '', slug: '', locale, translations: {}, status: 'draft' as ContentStatus, seo: {}, createdAt: now, updatedAt: now, blocks: [] }
  if (type === 'article') return { ...common, type, excerpt: '', categoryIds: [], tagIds: [], keywords: [] } as Article
  if (type === 'event') {
    const start = new Date(Date.now() + 7 * 86400000)
    start.setUTCHours(8, 0, 0, 0)
    return { ...common, type, startAt: start.toISOString(), endAt: new Date(start.getTime() + 2 * 3600000).toISOString(), allDay: false, categoryIds: [] } as EventContent
  }
  return { ...common, type, menu: { show: true } } as Page
}

function describePublish(r: PublishResultDto): CallToolResult {
  switch (r.kind) {
    case 'published':
      return json({ resultat: r.content.status === 'draft' ? 'brouillon envoyé au site' : 'publié', url: r.url ?? r.content.remote?.url, contenu: summary(r.content) })
    case 'scheduled-remote':
      return json({ resultat: 'programmé sur le site', publishAt: r.content.publishAt, contenu: summary(r.content) })
    case 'scheduled-local':
      return json({ resultat: 'programmé dans l’éditeur', avertissement: r.warning, contenu: summary(r.content) })
    case 'invalid':
      return fail(`Publication impossible : ${r.issues.map((i) => i.message).join(' ')}`)
    case 'conflict':
      return fail('Le contenu a été modifié sur le site depuis la dernière récupération. L’utilisateur doit choisir la version à garder dans l’éditeur.')
    case 'error':
      return fail(`${r.step ? `Étape « ${r.step} » : ` : ''}${r.message}`)
  }
}

const INSTRUCTIONS = `Éditeur de pages d'un site web (actualités, pages, événements), en français.
- Les contenus sont composés de blocs : appelez catalogue_blocs avant d'écrire des blocs.
- Les médias se choisissent dans la médiathèque (lister_medias) ; on ne peut pas y ajouter de fichier depuis l'IA.
- Chaque modification est enregistrée localement avec une version ; rien ne part sur le site sans publier_contenu, que l'utilisateur doit accepter dans l'application.
- Avant de publier, appelez verifier_contenu et corrigez les erreurs.`

/** Construit une instance du serveur MCP (une par requête HTTP ou connexion). */
export function createEditorMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({ name: MCP_SERVER_NAME, title: 'Éditeur de pages', version: deps.version }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS })
  const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  const local = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }

  server.registerTool('infos_projet', { title: 'Informations du projet', description: 'Nom du projet, langues, site cible et ce qu’il accepte, formats d’images imposés, nombre de contenus.', inputSchema: z.object({}), annotations: ro }, () =>
    guard(async () => {
      const { store } = deps.project()
      const cfg = await store.getConfig()
      const contents = await store.listContents()
      const count = (t: ContentType) => contents.filter((c) => c.type === t).length
      return json({
        projet: cfg.name,
        langues: cfg.locales,
        langueParDefaut: cfg.defaultLocale,
        multilingue: cfg.multilingual,
        siteCible: await deps.site(),
        formatsImages: cfg.mediaFormats.map((f) => ({ name: f.name, label: f.label, largeur: f.width, hauteur: f.height })),
        contenus: { article: count('article'), page: count('page'), event: count('event') }
      })
    })
  )

  server.registerTool('catalogue_blocs', { title: 'Catalogue des blocs', description: 'Types de blocs disponibles, leurs propriétés et un exemple de chacun.', inputSchema: z.object({}), annotations: ro }, async () => json(blockCatalog()))

  server.registerTool(
    'lister_contenus',
    {
      title: 'Lister les contenus',
      description: 'Liste les actualités (article), pages (page) et événements (event) du projet, les plus récents d’abord.',
      inputSchema: z.object({
        type: z.enum(TYPES).optional(),
        status: z.enum(STATUSES).optional(),
        recherche: z.string().optional().describe('Texte cherché dans le titre et le corps.'),
        limite: z.number().int().min(1).max(500).optional().describe('100 par défaut.')
      }),
      annotations: ro
    },
    ({ type, status, recherche, limite }) =>
      guard(async () => {
        const q = recherche?.toLowerCase().trim()
        const list = (await deps.project().store.listContents()).filter(
          (c) => (!type || c.type === type) && (!status || c.status === status) && (!q || `${c.title} ${stripHtml(JSON.stringify(c.blocks))}`.toLowerCase().includes(q))
        )
        return json({ total: list.length, contenus: list.slice(0, limite ?? 100).map(summary) })
      })
  )

  server.registerTool('lire_contenu', { title: 'Lire un contenu', description: 'Contenu complet (champs et blocs), au format du dossier de projet.', inputSchema: z.object({ id: z.string() }), annotations: ro }, ({ id }) =>
    guard(async () => json(await deps.project().store.getContent(id)))
  )

  server.registerTool(
    'creer_contenu',
    {
      title: 'Créer un contenu',
      description: 'Crée un brouillon local (actualité, page ou événement). Rien n’est envoyé au site.',
      inputSchema: z.object({ type: z.enum(TYPES), locale: z.string().optional().describe('Langue (langue par défaut du projet si absente).'), ...contentFields, title: z.string().min(1).describe('Titre (niveau 1).') }),
      annotations: local
    },
    ({ type, locale, ...fields }) =>
      guard(async () => {
        const { store, library } = deps.project()
        const cfg = await store.getConfig()
        if (locale && !cfg.locales.includes(locale)) return fail(`Langue non prévue dans le projet : ${locale} (langues : ${cfg.locales.join(', ')}).`)
        const c = await applyFields(newContent(type, locale ?? cfg.defaultLocale), fields, store, library)
        if (!c.slug) c.slug = slugify(c.title)
        const saved = await store.saveContent(c, { label: 'Créé par l’assistant IA' })
        deps.changed('contents', saved.id)
        return json({ cree: summary(saved) })
      })
  )

  server.registerTool(
    'modifier_contenu',
    {
      title: 'Modifier un contenu',
      description: 'Modifie les champs donnés d’un contenu (les autres ne changent pas). « blocks » remplace tout le corps : partez de lire_contenu et gardez les id des blocs conservés. Crée une version, restaurable dans l’éditeur.',
      inputSchema: z.object({ id: z.string(), ...contentFields }),
      annotations: { ...local, idempotentHint: true }
    },
    ({ id, ...fields }) =>
      guard(async () => {
        const { store, library } = deps.project()
        const before = await store.getContent(id)
        const saved = await store.saveContent(await applyFields(before, fields, store, library), { label: 'Modifié par l’assistant IA' })
        deps.changed('contents', saved.id)
        return json({ modifie: summary(saved), avertissement: before.status === 'published' ? 'Contenu déjà publié : la modification reste locale tant qu’il n’est pas republié.' : undefined })
      })
  )

  server.registerTool(
    'verifier_contenu',
    { title: 'Vérifier avant publication', description: 'Contrôles faits avant publication : titre, adresse, textes alternatifs, hiérarchie des intertitres, vidéos, liens…', inputSchema: z.object({ id: z.string() }), annotations: ro },
    ({ id }) =>
      guard(async () => {
        const { store, library } = deps.project()
        const issues = validateContent(await store.getContent(id), localRenderContext(await library.list(), (m) => m.file, await store.listForms()))
        return json({ publiable: !issues.some((i) => i.level === 'error'), problemes: issues })
      })
  )

  server.registerTool(
    'apercu_html',
    { title: 'HTML du contenu', description: 'HTML produit par les blocs (spécification HTML de l’éditeur), sans l’habillage du site. Les images pointent vers le nom du fichier.', inputSchema: z.object({ id: z.string() }), annotations: ro },
    ({ id }) =>
      guard(async () => {
        const { store, library } = deps.project()
        const c = await store.getContent(id)
        const ctx = localRenderContext(await library.list(), (m) => m.originalName, await store.listForms())
        return { content: [{ type: 'text', text: `<h1>${c.title}</h1>\n${renderBlocks(c.blocks, ctx)}` }] }
      })
  )

  server.registerTool('lister_taxonomies', { title: 'Catégories et tags', description: 'Catégories et tags du projet, avec leurs id.', inputSchema: z.object({}), annotations: ro }, () =>
    guard(async () => {
      const list = await deps.project().store.listTaxonomies()
      const pick = (t: Taxonomy) => ({ id: t.id, name: t.name, slug: t.slug, parentId: t.parentId })
      return json({ categories: list.filter((t) => t.kind === 'category').map(pick), tags: list.filter((t) => t.kind === 'tag').map(pick) })
    })
  )

  server.registerTool(
    'creer_taxonomie',
    { title: 'Créer une catégorie ou un tag', description: 'Crée une catégorie ou un tag. Renvoie l’existant si le nom existe déjà.', inputSchema: z.object({ kind: z.enum(['category', 'tag']), name: z.string().min(1), parentId: z.string().optional() }), annotations: { ...local, idempotentHint: true } },
    ({ kind, name, parentId }) =>
      guard(async () => {
        const { store } = deps.project()
        const list = await store.listTaxonomies()
        const existing = list.find((t) => t.kind === kind && t.name.toLowerCase() === name.trim().toLowerCase())
        if (existing) return json({ existant: existing })
        if (parentId && !list.some((t) => t.id === parentId && t.kind === kind)) return fail(`Parent inconnu : ${parentId}.`)
        const t = await store.saveTaxonomy({ id: newId('t'), kind, name: name.trim(), slug: slugify(name), parentId, order: list.filter((x) => x.kind === kind).length })
        deps.changed('taxonomies', t.id)
        return json({ cree: t })
      })
  )

  server.registerTool(
    'lister_medias',
    {
      title: 'Médiathèque',
      description: 'Images et documents de la médiathèque, avec leur id, leur texte alternatif et leur légende.',
      inputSchema: z.object({ kind: z.enum(['image', 'document']).optional(), recherche: z.string().optional(), sansTexteAlternatif: z.boolean().optional().describe('Seulement les images sans texte alternatif.') }),
      annotations: ro
    },
    ({ kind, recherche, sansTexteAlternatif }) =>
      guard(async () => {
        const q = recherche?.toLowerCase().trim()
        const list = (await deps.project().library.list()).filter(
          (m) => (!kind || m.kind === kind) && (!q || `${m.originalName} ${m.alt} ${m.caption ?? ''} ${m.folder ?? ''}`.toLowerCase().includes(q)) && (!sansTexteAlternatif || (m.kind === 'image' && !m.alt.trim()))
        )
        return json(list.map((m) => ({ id: m.id, kind: m.kind, name: m.originalName, alt: m.alt, caption: m.caption, credit: m.credit, folder: m.folder, width: m.width, height: m.height, size: m.size })))
      })
  )

  server.registerTool(
    'modifier_media',
    { title: 'Décrire un média', description: 'Modifie le texte alternatif, la légende ou le crédit d’un média.', inputSchema: z.object({ id: z.string(), alt: z.string().optional(), caption: z.string().optional(), credit: z.string().optional() }), annotations: { ...local, idempotentHint: true } },
    ({ id, ...patch }) =>
      guard(async () => {
        const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
        const m = await deps.project().library.update(id, clean)
        deps.changed('media', id)
        return json({ id: m.id, name: m.originalName, alt: m.alt, caption: m.caption, credit: m.credit })
      })
  )

  server.registerTool('lister_formulaires', { title: 'Formulaires', description: 'Formulaires conçus dans l’éditeur, à insérer avec un bloc « form ».', inputSchema: z.object({}), annotations: ro }, () =>
    guard(async () => json((await deps.project().store.listForms()).map((f) => ({ id: f.id, name: f.name, fields: f.fields.map((x) => x.label) }))))
  )

  server.registerTool(
    'publier_contenu',
    {
      title: 'Publier sur le site',
      description: 'Envoie le contenu au site cible : brouillon distant (draft), programmation (scheduled, avec publishAt) ou publication (published). L’utilisateur doit accepter dans l’application ; sinon rien n’est envoyé.',
      inputSchema: z.object({ id: z.string(), status: z.enum(['draft', 'scheduled', 'published']), publishAt: iso.optional().describe('Obligatoire pour scheduled.') }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    ({ id, status, publishAt }) =>
      guard(async () => {
        const c = await deps.project().store.getContent(id)
        const site = await deps.site()
        if (!site) return fail('Aucun site cible : l’utilisateur doit brancher un outil dans « Outils connectés ».')
        if (status === 'scheduled' && !publishAt) return fail('Indiquez publishAt pour programmer.')
        const what = status === 'draft' ? 'envoyer en brouillon' : status === 'scheduled' ? `programmer pour le ${new Date(publishAt!).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Paris' })}` : 'publier'
        const ok = await deps.confirm({ message: `L’assistant IA demande à ${what} « ${c.title} » sur ${site.name}.`, detail: `Site : ${site.baseUrl}\nAcceptez seulement si vous avez relu le contenu dans l’éditeur.` })
        if (!ok) return fail('L’utilisateur a refusé : rien n’a été envoyé au site.')
        const r = await deps.publish({ contentId: id, status, publishAt })
        deps.changed('contents', id)
        return describePublish(r)
      })
  )

  return server
}
