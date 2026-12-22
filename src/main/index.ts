import { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import SftpClient from 'ssh2-sftp-client'
import { secretKeyOf, type Article, type Content, type ContentType, type EventContent, type Page, type ProjectConfig, type SiteConfig, type Taxonomy } from '@shared/model'
import { formForSite, type FormDefinition } from '@shared/forms'
import { buildMenuTree, type MenuNode } from '@shared/menu'
import { BLOCKS_CSS, RUNTIME_JS, renderBlocks } from '@shared/blocks'
import { isAbsoluteHttpUrl } from '@shared/share'
import { eventsToIcs } from '@shared/ics'
import { escapeHtml, newId } from '@shared/util'
import { insertBanner, versionBanner, versionFileName } from '@shared/versionExport'
import type { PublishResultDto } from '@shared/api'
import { ProjectStore } from './project/store'
import { MediaLibrary } from './media/library'
import { SecretVault } from './secrets'
import { ConsentManager } from './consent'
import { createConnector } from './connectors'
import { isAvailable, toolFor } from '@shared/catalog'
import type { Connector, MenuItemOut, OutgoingContent } from './connectors/types'
import { ConnectorError } from './connectors/types'
import { StaticConnector } from './connectors/static'
import { Publisher, localRenderContext } from './publish'
import { buildTemplate, fillTemplate, genericTemplate, loadTemplate, saveTemplate } from './preview/template'
import { htmlToBlocks } from './importer/htmlToBlocks'
import { SiteImporter, USER_AGENT } from './importer/siteImport'
import { LocalScheduler } from './scheduler'
import { writeStaticNewsIndex } from './staticNews'
import { startAutoUpdate } from './updater'
import { GoogleAnalytics, parseServiceAccount } from './analytics/google'
import { ANALYTICS_PERIODS, analyticsSecretKey, normalizePropertyId, type AnalyticsConfig, type AnalyticsPeriod } from '@shared/analytics'
import { readPageTags, wordpressPlugin } from './analytics/tags'
import { McpController } from './mcp/controller'
import type { McpDeps } from './mcp/tools'

protocol.registerSchemesAsPrivileged([{ scheme: 'edmedia', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

let win: BrowserWindow | null = null
let store: ProjectStore | null = null
let library: MediaLibrary | null = null
let scheduler: LocalScheduler | null = null

const userFile = (name: string) => join(app.getPath('userData'), name)
const vault = () => new SecretVault(userFile('secrets.json'), safeStorage)
const CONSENT_DETAIL = {
  import: 'L’éditeur va télécharger des pages et des images de ce site pour les convertir en contenus modifiables. Il respecte robots.txt et limite le rythme à une page par seconde.',
  template: 'L’éditeur va télécharger une page de ce site et ses feuilles de style pour construire l’aperçu fidèle.',
  pull: 'L’éditeur va lire les contenus de ce site avec votre compte (liste, textes et images) pour les récupérer dans le projet.',
  tags: 'L’éditeur va lire une page de ce site pour y chercher les balises de suivi (Google Analytics, Matomo…).'
} as const

// Demandée la première fois que l'utilisateur demande de lire un site ; l'accord est ensuite mémorisé pour ce site.
const consent = () =>
  new ConsentManager(userFile('autorisations-analyse.json'), async ({ origin, purpose }) => {
    const r = await dialog.showMessageBox(win!, {
      type: 'question',
      title: 'Autorisation de lecture du site',
      message: `Autoriser l’éditeur à lire ${origin} ?`,
      detail: `${CONSENT_DETAIL[purpose]}\n\nCette question n’est posée qu’une fois par site. Vous pourrez retirer l’autorisation dans « Outils connectés ».`,
      buttons: ['Autoriser', 'Refuser'],
      defaultId: 0,
      cancelId: 1
    })
    return { allow: r.response === 0 }
  })

async function requireConsent(url: string, purpose: 'import' | 'template' | 'pull' | 'tags') {
  if (!(await consent().check(url, purpose))) throw new ConnectorError(`Lecture de ${new URL(url).origin} refusée : rien n’a été téléchargé.`)
}

function need(): { store: ProjectStore; library: MediaLibrary } {
  if (!store || !library) throw new Error('Aucun projet ouvert.')
  return { store, library }
}

function send(channel: 'progress' | 'scheduler' | 'notice' | 'external-change', msg: string) {
  win?.webContents.send(channel, msg)
}

async function activeSite(): Promise<{ cfg: ProjectConfig; site: SiteConfig }> {
  const cfg = await need().store.getConfig()
  const site = cfg.sites.find((s) => s.id === cfg.activeSiteId) ?? cfg.sites.find((s) => isAvailable(s.connector))
  if (!site) throw new ConnectorError('Aucun site cible : branchez un outil dans « Outils connectés ».')
  return { cfg, site }
}

async function connectorFor(site: SiteConfig): Promise<Connector> {
  const secret = await vault().get(secretKeyOf(site))
  const connector = createConnector(site, {
    ctx: { fetch: (input, init) => net.fetch(input as string, init), log: (msg) => send('notice', msg) },
    secret,
    wrap: (out) => wrapForStatic(out),
    sftpFactory: async () => new SftpClient() as never
  })
  if (connector instanceof StaticConnector) connector.audienceTag = (await need().store.getConfig()).analytics?.tag
  return connector
}

/** Page complète pour l'export statique : gabarit capturé si présent, sinon thème générique. */
async function wrapForStatic(out: OutgoingContent): Promise<string> {
  const { store } = need()
  const cfg = await store.getConfig()
  const tpl = (await loadTemplate(store, out.content.type)) ?? genericTemplate({ primary: cfg.theme.colors[0]?.value, fontFamily: cfg.theme.fontFamily })
  const og =
    `<meta name="description" content="${escapeHtml(out.seo.description)}">` +
    shareHead(out) +
    `<meta property="og:title" content="${escapeHtml(out.seo.title)}">` +
    `<meta property="og:description" content="${escapeHtml(out.seo.description)}">` +
    (out.seo.imageUrl ? `<meta property="og:image" content="${escapeHtml(out.seo.imageUrl)}">` : '')
  let body = out.html
  if (out.content.type === 'event') body = eventHeader(out.content) + body
  const page = fillTemplate(tpl, out.content.title, body, { extraHead: og })
  return page.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(out.seo.title)}</title>`).replace(/<html[^>]*>/, `<html lang="${out.content.locale}">`)
}

/** Export statique : page « Actualités » avec filtres par catégorie et période (B13). */
async function refreshStaticNews(site: SiteConfig, connector: Connector): Promise<void> {
  if (!(connector instanceof StaticConnector)) return
  const { store, library } = need()
  const cfg = await store.getConfig()
  const paths = (site.settings as { paths?: Partial<Record<ContentType, string>> }).paths
  await writeStaticNewsIndex(
    connector,
    { contents: await store.listContents(), taxonomies: await store.listTaxonomies(), media: await library.list(), locale: cfg.multilingual ? cfg.defaultLocale : undefined, articlesPath: paths?.article },
    async (title, body, extraHead) => {
      const tpl = (await loadTemplate(store, 'page')) ?? genericTemplate({ primary: cfg.theme.colors[0]?.value, fontFamily: cfg.theme.fontFamily })
      const page = fillTemplate(tpl, title, body, { extraHead })
      return page.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`).replace(/<html[^>]*>/, `<html lang="${cfg.defaultLocale}">`)
    }
  )
}

/** Balises de partage (B12) : adresse canonique, type et carte large pour X. */
function shareHead(out: OutgoingContent): string {
  const url = isAbsoluteHttpUrl(out.pageUrl) ? out.pageUrl : undefined
  return (
    (url ? `<link rel="canonical" href="${escapeHtml(url)}"><meta property="og:url" content="${escapeHtml(url)}">` : '') +
    `<meta property="og:type" content="${out.content.type === 'article' ? 'article' : 'website'}">` +
    `<meta name="twitter:card" content="${out.seo.imageUrl ? 'summary_large_image' : 'summary'}">`
  )
}

function eventHeader(e: EventContent): string {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString('fr-FR', e.allDay ? { dateStyle: 'full' } : { dateStyle: 'full', timeStyle: 'short' })
  return (
    `<p class="ed-event"><time datetime="${e.startAt}">${fmt(e.startAt)}</time> – <time datetime="${e.endAt}">${fmt(e.endAt)}</time>` +
    (e.location ? `<br>${escapeHtml(e.location)}` : '') +
    (e.registrationUrl ? `<br><a class="ed-btn ed-btn--primary" href="${escapeHtml(e.registrationUrl)}">S’inscrire</a>` : '') +
    `</p>`
  )
}

function mediaUrl(id: string, format?: string, v?: string) {
  return `edmedia://media/${id}?${format ? `f=${encodeURIComponent(format)}&` : ''}v=${v ?? ''}`
}

async function renderPreview(c: Content, mode: 'template' | 'generic') {
  const { store, library } = need()
  const cfg = await store.getConfig()
  const media = await library.list()
  const ctx = localRenderContext(media, (m, f) => mediaUrl(m.id, f, m.sha256.slice(0, 8)), await store.listForms())
  // Partage (B12) : adresse publiée si connue, sinon celle du site, pour que les liens s'affichent dans l'aperçu.
  const site = cfg.sites.find((x) => x.id === cfg.activeSiteId) ?? cfg.sites[0]
  ctx.page = { title: c.title, url: c.remote?.url || site?.baseUrl }
  let body = renderBlocks(c.blocks, ctx)
  if (c.type === 'article' && c.coverMediaId) {
    const cover = ctx.resolveMedia(c.coverMediaId, 'une')
    if (cover) body = `<figure class="ed-image ed-align-full"><img src="${cover.src}" alt="${escapeHtml(cover.alt)}"></figure>` + body
  }
  if (c.type === 'event') body = eventHeader(c) + body
  const tpl = mode === 'template' ? await loadTemplate(store, c.type) : undefined
  const base = tpl ?? genericTemplate({ primary: cfg.theme.colors[0]?.value, fontFamily: cfg.theme.fontFamily })
  const html = fillTemplate(base, c.title, body)
  // Servi par edmedia://preview/<jeton> : document distinct, avec son propre contexte, pour que le script des blocs s'exécute.
  const token = newId()
  previewCache.set(token, html)
  if (previewCache.size > 20) previewCache.delete(previewCache.keys().next().value!)
  return { html, hasTemplate: !!tpl, url: `edmedia://preview/${token}` }
}

const previewCache = new Map<string, string>()

/** Page autonome pour relecture : rendu dans le gabarit, images intégrées en data: pour l'envoyer par e-mail. */
async function standaloneHtml(c: Content): Promise<string> {
  let { html } = await renderPreview(c, 'template')
  const { library, store } = need()
  const formats = (await store.getConfig()).mediaFormats
  for (const m of await library.list()) {
    const re = new RegExp(`edmedia://media/${m.id}\\?(?:f=([\\w-]+)&)?v=[\\w]*`, 'g')
    for (const match of [...html.matchAll(re)]) {
      const fmt = match[1] ? formats.find((f) => f.name === match[1]) : undefined
      const v = await library.variant(m.id, fmt)
      const data = `data:${v.mime};base64,${(await fs.readFile(v.path)).toString('base64')}`
      html = html.split(match[0]).join(data)
    }
  }
  return html
}

// Opérations longues liées au projet ouvert (publication, import, menu) : changer de projet en cours de route
// ferait lire ou écrire la suite de l'opération dans le nouveau projet.
let running = 0
function duringProject<A extends unknown[], R>(fn: (...a: A) => Promise<R>): (...a: A) => Promise<R> {
  return async (...a) => {
    running++
    try {
      return await fn(...a)
    } finally {
      running--
    }
  }
}
function assertCanSwitch() {
  if (running) throw new Error('Une publication ou un import est en cours : attendez la fin avant de changer de projet.')
}

async function setProject(s: ProjectStore) {
  store = s
  library = new MediaLibrary(s)
  await fs.writeFile(userFile('dernier-projet.txt'), s.root, 'utf8')
  scheduler?.stop()
  let schedules = false
  try {
    const { site } = await activeSite()
    schedules = (await connectorFor(site)).describe().scheduling
  } catch {
    /* pas de site */
  }
  scheduler = new LocalScheduler({
    listContents: () => s.listContents(),
    siteSchedules: () => schedules,
    publish: async (id) => {
      const r = await doPublish({ contentId: id, status: 'published', fromScheduler: true } as never)
      if (r.kind === 'error') throw new Error(r.message)
      send('scheduler', `Publication programmée effectuée : ${r.kind === 'published' ? r.content.title : id}`)
    },
    unpublish: duringProject(async (id) => {
      const { site } = await activeSite()
      const connector = await connectorFor(site)
      const c = await new Publisher(s, library!, site, connector).unpublish(id)
      if (c.type === 'article') await refreshStaticNews(site, connector)
      send('scheduler', `Dépublication programmée effectuée : ${c.title}`)
    }),
    onError: (id, e) => send('scheduler', `Échec de la publication programmée (${id}) : ${e.message}`)
  })
  scheduler.start()
  return { root: s.root, config: await s.getConfig() }
}

const doPublish = duringProject(async (req: { contentId: string; status: 'draft' | 'scheduled' | 'published'; publishAt?: string; force?: boolean; fromScheduler?: boolean }): Promise<PublishResultDto> => {
  try {
    const { store, library } = need()
    const { site } = await activeSite()
    const connector = await connectorFor(site)
    if (connector instanceof StaticConnector) await connector.writeAssets(BLOCKS_CSS, RUNTIME_JS)
    const pub = new Publisher(store, library, site, connector, (step) => send('progress', step))
    const r = await pub.publish(req)
    if (connector instanceof StaticConnector && r.kind === 'published' && r.content.type === 'event') {
      const events = (await store.listContents()).filter((c): c is EventContent => c.type === 'event' && c.status === 'published')
      await connector.writeFile('agenda/agenda.ics', eventsToIcs(events))
    }
    if (r.kind === 'published' && r.content.type === 'article') await refreshStaticNews(site, connector)
    return r
  } catch (e) {
    const err = e as ConnectorError
    return { kind: 'error', message: err.message, step: err.step }
  }
})

// ---------- Assistant IA (serveur MCP) ----------
// Une IA branchée sur l'éditeur lit et rédige dans le projet ouvert ; publier passe par l'accord de l'utilisateur.
const mcpDeps: McpDeps = {
  project: need,
  version: app.getVersion(),
  site: async () => {
    try {
      const { site } = await activeSite()
      let capabilities = null
      try {
        capabilities = (await connectorFor(site)).describe()
      } catch {
        /* outil incomplet */
      }
      return { name: site.name, baseUrl: site.baseUrl, tool: toolFor(site.connector).label, capabilities }
    } catch {
      return null
    }
  },
  publish: (req) => doPublish(req),
  confirm: async ({ message, detail }) => {
    if (!win) return false
    if (win.isMinimized()) win.restore()
    win.flashFrame(true)
    const r = await dialog.showMessageBox(win, { type: 'question', title: 'Demande de l’assistant IA', message, detail, buttons: ['Accepter', 'Refuser'], defaultId: 1, cancelId: 1 })
    win.flashFrame(false)
    return r.response === 0
  },
  changed: (what, id) => send('external-change', JSON.stringify({ what, id }))
}
const mcp = new McpController(
  userFile('assistant-ia.json'),
  mcpDeps,
  { exe: process.execPath, script: app.isPackaged ? join(process.resourcesPath, 'mcp-bridge.cjs') : join(app.getAppPath(), 'resources', 'mcp-bridge.cjs') },
  (msg) => console.error(msg)
)

function newContentFromRemote(type: ContentType, base: Partial<Content>): Content {
  const now = new Date().toISOString()
  const common = { id: newId('c'), title: '', slug: '', locale: 'fr', translations: {}, status: 'draft' as const, seo: {}, createdAt: now, updatedAt: now, blocks: [], ...base }
  if (type === 'article') return { excerpt: '', categoryIds: [], tagIds: [], keywords: [], ...common, type } as Article
  if (type === 'event') return { startAt: now, endAt: now, allDay: false, categoryIds: [], ...common, type } as EventContent
  return { ...common, type } as Page
}

function registerIpc() {
  const h = <A extends unknown[], R>(ch: string, fn: (...a: A) => Promise<R> | R) => ipcMain.handle(ch, (_e, ...a) => fn(...(a as A)))

  // ---------- Projet ----------
  h('project:current', async () => (store ? { root: store.root, config: await store.getConfig() } : null))
  h('project:create', async () => {
    assertCanSwitch()
    const r = await dialog.showOpenDialog(win!, { title: 'Choisir un dossier vide pour le projet', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const name = r.filePaths[0].split(/[\\/]/).pop() ?? 'Mon site'
    assertCanSwitch()
    return setProject(await ProjectStore.create(r.filePaths[0], name))
  })
  h('project:open', async () => {
    assertCanSwitch()
    const r = await dialog.showOpenDialog(win!, { title: 'Ouvrir un dossier de projet', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const opened = await ProjectStore.open(r.filePaths[0])
    await opened.getConfig() // illisible : on garde le projet actuel
    assertCanSwitch()
    return setProject(opened)
  })
  h('project:saveConfig', async (cfg: ProjectConfig) => {
    // Un outil retiré emporte son identifiant : on l'efface du coffre du poste.
    const before = await need().store.getConfig()
    for (const old of before.sites) if (!cfg.sites.some((s) => s.id === old.id)) await vault().delete(secretKeyOf(old))
    if (before.analytics && before.analytics.id !== cfg.analytics?.id) await vault().delete(analyticsSecretKey(before.analytics.id))
    await need().store.saveConfig(cfg)
    if (store) await setProject(store)
  })

  // ---------- Contenus ----------
  h('contents:list', () => need().store.listContents())
  h('contents:get', (id: string) => need().store.getContent(id))
  h('contents:save', (c: Content, label?: string) => need().store.saveContent(c, { label }))
  // Enregistrement automatique : pas de nouvelle version (les 10 versions sont réservées aux enregistrements volontaires et publications).
  h('contents:autosave', (c: Content) => need().store.saveContent(c, { skipVersion: true }))
  h('contents:remove', (id: string) => need().store.deleteContent(id))
  h('contents:duplicate', (id: string) => need().store.duplicateContent(id))
  h('contents:versions', (id: string) => need().store.listVersions(id))
  h('contents:version', (id: string, f: string) => need().store.getVersion(id, f))
  h('contents:restore', (id: string, f: string) => need().store.restoreVersion(id, f))
  h('contents:exportJson', async (id: string) => {
    const c = await need().store.getContent(id)
    const r = await dialog.showSaveDialog(win!, { defaultPath: `${c.slug || c.id}.json`, filters: [{ name: 'Contenu', extensions: ['json'] }] })
    if (r.canceled || !r.filePath) return false
    await fs.writeFile(r.filePath, await need().store.exportContent(id), 'utf8')
    return true
  })
  h('contents:importJson', async () => {
    const r = await dialog.showOpenDialog(win!, { filters: [{ name: 'Contenu', extensions: ['json'] }], properties: ['openFile'] })
    if (r.canceled || !r.filePaths[0]) return null
    return need().store.importContent(await fs.readFile(r.filePaths[0], 'utf8'))
  })
  h('contents:exportHtml', async (c: Content) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: `${c.slug || 'apercu'}.html`, filters: [{ name: 'Page HTML', extensions: ['html'] }] })
    if (r.canceled || !r.filePath) return false
    await fs.writeFile(r.filePath, await standaloneHtml(c), 'utf8')
    return true
  })
  // Une version de l'historique en page HTML de relecture (bandeau indiquant la version).
  h('contents:exportVersionHtml', async (id: string, file: string) => {
    const v = await need().store.readVersion(id, file)
    const r = await dialog.showSaveDialog(win!, {
      defaultPath: versionFileName(v.content.slug, v.savedAt),
      filters: [{ name: 'Page HTML', extensions: ['html'] }]
    })
    if (r.canceled || !r.filePath) return false
    await fs.writeFile(r.filePath, insertBanner(await standaloneHtml(v.content), versionBanner(v)), 'utf8')
    return true
  })
  h('contents:exportPdf', async (c: Content) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: `${c.slug || 'contenu'}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (r.canceled || !r.filePath) return false
    const { html } = await renderPreview(c, 'template')
    const tmp = join(tmpdir(), `apercu-${newId()}.html`)
    await fs.writeFile(tmp, html, 'utf8')
    const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
    try {
      await pdfWin.loadURL(pathToFileURL(tmp).href)
      await fs.writeFile(r.filePath, await pdfWin.webContents.printToPDF({ printBackground: true, pageSize: 'A4' }))
    } finally {
      pdfWin.destroy()
      await fs.rm(tmp, { force: true })
    }
    return true
  })
  h('contents:exportIcs', async () => {
    const events = (await need().store.listContents()).filter((c): c is EventContent => c.type === 'event')
    const r = await dialog.showSaveDialog(win!, { defaultPath: 'agenda.ics', filters: [{ name: 'Calendrier', extensions: ['ics'] }] })
    if (r.canceled || !r.filePath) return false
    await fs.writeFile(r.filePath, eventsToIcs(events), 'utf8')
    return true
  })
  h('contents:backup', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'Dossier de sauvegarde', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return false
    const dest = join(r.filePaths[0], `sauvegarde-${new Date().toISOString().slice(0, 10)}`)
    await fs.cp(need().store.root, dest, { recursive: true })
    return true
  })

  // ---------- Catégories et tags ----------
  h('tax:list', () => need().store.listTaxonomies())
  h('tax:save', (t: Taxonomy) => need().store.saveTaxonomy(t))
  h('tax:remove', (id: string) => need().store.deleteTaxonomy(id))
  h('tax:merge', (a: string, b: string) => need().store.mergeTaxonomy(a, b))

  // ---------- Médiathèque ----------
  const importMany = async (paths: string[], folder?: string) => {
    const imported = []
    const errors: string[] = []
    for (const p of paths) {
      try {
        imported.push(await need().library.import(p, { folder }))
      } catch (e) {
        errors.push((e as Error).message)
      }
    }
    return { imported, errors }
  }
  h('media:list', () => need().library.list())
  h('media:importDialog', async (folder?: string) => {
    const r = await dialog.showOpenDialog(win!, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images et documents', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'txt', 'csv'] }]
    })
    if (r.canceled) return { imported: [], errors: [] }
    return importMany(r.filePaths, folder)
  })
  h('media:importPaths', (paths: string[], folder?: string) => importMany(paths, folder))
  h('media:update', (id: string, patch: never) => need().library.update(id, patch))
  h('media:replace', async (id: string) => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'] })
    if (r.canceled || !r.filePaths[0]) return null
    return need().library.replace(id, r.filePaths[0])
  })
  h('media:remove', (id: string) => need().library.remove(id))

  // ---------- Aperçu ----------
  h('preview:render', (c: Content, mode: 'template' | 'generic') => renderPreview(c, mode))
  h('preview:capture', async (type: ContentType, url: string, selector?: string) => {
    if (!(await consent().check(url, 'template'))) return { ok: false, message: 'Lecture du site refusée : rien n’a été téléchargé.' }
    try {
      const get = async (u: string) => {
        const r = await net.fetch(u, { headers: { 'User-Agent': USER_AGENT } })
        if (!r.ok) throw new Error(`Erreur ${r.status} sur ${u}`)
        return r.text()
      }
      const res = await buildTemplate(url, await get(url), get, selector)
      await saveTemplate(need().store, type, res.html)
      const cfg = await need().store.getConfig()
      const { site } = await activeSite().catch(() => ({ site: undefined }))
      if (site) {
        site.template = {
          sourceUrl: { ...(site.template?.sourceUrl ?? {}), [type]: url },
          contentSelector: { ...(site.template?.contentSelector ?? {}), [type]: res.selector },
          capturedAt: new Date().toISOString()
        }
        cfg.sites = cfg.sites.map((s) => (s.id === site.id ? site : s))
        await need().store.saveConfig(cfg)
      }
      return { ok: true, message: `Gabarit capturé (zone de contenu : ${res.selector}, ${res.stylesheets} feuille(s) de style).` }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })
  h('preview:native', async (c: Content) => {
    const { site } = await activeSite()
    const connector = await connectorFor(site)
    if (!connector.describe().preview) return { ok: false, message: 'Ce site ne propose pas d’aperçu natif : utilisez l’aperçu dans le gabarit.' }
    await need().store.saveContent(c, { label: 'Avant aperçu sur le site' })
    const status = c.status === 'published' || c.status === 'scheduled' ? c.status : 'draft'
    const r = await doPublish({ contentId: c.id, status: status === 'scheduled' ? 'scheduled' : status, publishAt: c.publishAt })
    if (r.kind === 'error') return { ok: false, message: `${r.step ? r.step + ' : ' : ''}${r.message}` }
    if (r.kind === 'invalid') return { ok: false, message: r.issues.map((i) => i.message).join(' ') }
    if (r.kind === 'conflict') return { ok: false, message: 'Le contenu a été modifié sur le site depuis votre dernière récupération : récupérez-le ou publiez en choisissant la version à garder.' }
    const url = await connector.previewUrl(r.content)
    if (!url) return { ok: false, message: 'Aucune adresse d’aperçu fournie par le site.' }
    const pw = new BrowserWindow({ width: 1280, height: 900, title: `Aperçu sur le site – ${c.title}`, webPreferences: { partition: 'persist:apercu-site', sandbox: true } })
    pw.setMenuBarVisibility(false)
    await pw.loadURL(url)
    return { ok: true, message: `Brouillon envoyé au site. Lien d’aperçu à partager : ${url}`, content: r.content }
  })

  // ---------- Sites ----------
  // Le secret est rangé sous une clé déduite de l'identifiant de l'outil : on peut l'enregistrer avant même d'enregistrer les réglages.
  const keyFor = async (siteId: string) => {
    const site = (await need().store.getConfig()).sites.find((s) => s.id === siteId)
    return secretKeyOf(site ?? { id: siteId })
  }
  h('sites:setSecret', async (siteId: string, secret: string) => vault().set(await keyFor(siteId), secret))
  h('sites:deleteSecret', async (siteId: string) => vault().delete(await keyFor(siteId)))
  h('sites:hasSecret', async (siteId: string) => vault().has(await keyFor(siteId)))
  h('sites:test', async (siteId: string, draft?: SiteConfig) => {
    try {
      // Test sur la configuration en cours de saisie si elle est fournie : pas besoin d'enregistrer avant de tester.
      const site = draft ?? (await need().store.getConfig()).sites.find((s) => s.id === siteId)
      if (!site) throw new Error('Outil introuvable')
      const c = await connectorFor(site)
      const { account } = await c.connect()
      return { ok: true, message: `Connexion réussie (compte : ${account}).`, account, capabilities: c.describe() }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })
  h('sites:capabilities', async () => {
    try {
      const { site } = await activeSite()
      return (await connectorFor(site)).describe()
    } catch {
      return null
    }
  })
  h('sites:listRemote', async (type: ContentType) => {
    const { site } = await activeSite()
    await requireConsent(site.baseUrl, 'pull')
    const items = await (await connectorFor(site)).listRemote(type, { status: 'any' })
    const local = await need().store.listContents()
    return items.map((it) => ({ ...it, localId: local.find((c) => c.remote?.id === it.id && c.type === type)?.id }))
  })
  h('sites:pull', duringProject(async (type: ContentType, remoteId: string) => {
    const { store, library } = need()
    const { site, cfg } = await activeSite()
    await requireConsent(site.baseUrl, 'pull')
    const conn = await connectorFor(site)
    const p = await conn.pull(type, remoteId)
    const conv = htmlToBlocks(p.html, p.url)
    const importer = new SiteImporter(store, library, (i, init) => net.fetch(i as string, init))
    const report = { imported: [], toCheck: [], missingImages: [], skipped: [] }
    const blocks = await importer.resolveImages(conv.blocks, conv.images, p.url ?? '', report)
    const tax = await store.listTaxonomies()
    const local = (await store.listContents()).find((c) => c.remote?.id === remoteId && c.type === type)
    const patch: Partial<Content> = {
      title: p.title, slug: p.slug, blocks, status: p.status, publishAt: p.status === 'scheduled' ? p.date : undefined,
      remote: { id: p.id, url: p.url, modifiedAt: p.modifiedAt }
    }
    const content = local ? ({ ...local, ...patch } as Content) : newContentFromRemote(type, { ...patch, locale: cfg.defaultLocale } as Partial<Content>)
    if (content.type === 'article') {
      if (p.excerpt !== undefined) content.excerpt = p.excerpt
      const mapIds = (ids?: string[]) => (ids ?? []).map((rid) => tax.find((t) => t.remote?.id === rid)?.id).filter((x): x is string => !!x)
      if (p.categoryRemoteIds) content.categoryIds = mapIds(p.categoryRemoteIds)
      if (p.tagRemoteIds) content.tagIds = mapIds(p.tagRemoteIds)
    }
    if (content.type === 'event' && p.event) Object.assign(content, p.event)
    return store.saveContent(content, { label: 'Récupéré depuis le site' })
  }))

  // ---------- Publication ----------
  h('publish:run', (req: { contentId: string; status: 'draft' | 'scheduled' | 'published'; publishAt?: string; force?: boolean }) => doPublish(req))
  h('publish:unpublish', duringProject(async (id: string) => {
    try {
      const { site } = await activeSite()
      const connector = await connectorFor(site)
      const c = await new Publisher(need().store, need().library, site, connector).unpublish(id)
      if (c.type === 'article') await refreshStaticNews(site, connector)
      return { ok: true, message: 'Contenu retiré du site (repassé en brouillon).', content: c }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  }))

  // ---------- Reprise de l'existant ----------
  h('importer:discover', async (siteUrl: string) => {
    if (!(await consent().check(siteUrl, 'import'))) return { ok: false, urls: [], message: 'Lecture du site refusée : rien n’a été téléchargé.' }
    const imp = new SiteImporter(need().store, need().library, (i, init) => net.fetch(i as string, init))
    const urls = await imp.discover(siteUrl)
    return { ok: true, urls, message: urls.length ? undefined : 'Aucun plan du site (sitemap.xml) trouvé : collez la liste des adresses à importer.' }
  })
  h('importer:run', duringProject(async (opts: { urls: string[]; type: 'article' | 'page'; selector?: string }) => {
    const origins = [...new Set(opts.urls.map((u) => new URL(u).origin))]
    for (const o of origins) if (!(await consent().check(o, 'import'))) return { ok: false, message: `Lecture de ${o} refusée : rien n’a été téléchargé.` }
    const cfg = await need().store.getConfig()
    const imp = new SiteImporter(need().store, need().library, (i, init) => net.fetch(i as string, init))
    const report = await imp.run({ ...opts, locale: cfg.defaultLocale, onProgress: (d, t, u) => send('progress', `Import ${d + 1}/${t} : ${u}`) })
    return { ok: true, report }
  }))

  // ---------- Formulaires (B07) ----------
  h('forms:list', () => need().store.listForms())
  h('forms:save', (f: FormDefinition) => need().store.saveForm(f))
  h('forms:remove', (id: string) => need().store.deleteForm(id))
  h('forms:usage', async (id: string) => (await need().store.contentsUsingForm(id)).map((c) => ({ id: c.id, title: c.title })))
  h('forms:exportJson', async (id: string) => {
    const f = (await need().store.listForms()).find((x) => x.id === id)
    if (!f) throw new Error('Formulaire introuvable')
    const r = await dialog.showSaveDialog(win!, { defaultPath: `formulaire-${f.slug}.json`, filters: [{ name: 'Formulaire', extensions: ['json'] }] })
    if (r.canceled || !r.filePath) return false
    await fs.writeFile(r.filePath, JSON.stringify({ format: 'editeur-pages/formulaire', version: 1, form: formForSite(f) }, null, 2), 'utf8')
    return true
  })

  // ---------- Menu du site (B05) ----------
  h('menu:siteMenus', async () => {
    try {
      const { site } = await activeSite()
      const c = await connectorFor(site)
      if (!c.listMenus) return { ok: false, message: 'Ce connecteur ne liste pas les menus du site.' }
      return { ok: true, menus: await c.listMenus() }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })
  h('menu:sync', duringProject(async () => {
    try {
      const { site } = await activeSite()
      const c = await connectorFor(site)
      if (!c.syncMenu) return { ok: false, message: 'Ce site ne permet pas de mettre à jour son menu depuis l’éditeur.' }
      const pages = (await need().store.listContents()).filter((x): x is Page => x.type === 'page')
      const toItems = (nodes: MenuNode[]): MenuItemOut[] =>
        nodes.map((n) => ({ localId: n.page.id, remoteId: n.page.status === 'published' ? n.page.remote?.id : undefined, label: n.label, url: n.page.remote?.url, children: toItems(n.children) }))
      const managed = pages.map((p) => p.remote?.id).filter((x): x is string => !!x)
      return { ok: true, message: await c.syncMenu(toItems(buildMenuTree(pages)), managed) }
    } catch (e) {
      const err = e as ConnectorError
      return { ok: false, message: `${err.step ? err.step + ' : ' : ''}${err.message}` }
    }
  }))

  // ---------- Statistiques (Google Analytics) ----------
  const analyticsClient = async (cfg: AnalyticsConfig): Promise<GoogleAnalytics> => {
    const propertyId = normalizePropertyId(cfg.propertyId)
    if (!propertyId) throw new Error('L’ID de propriété Google Analytics est absent ou incorrect.')
    const key = await vault().get(analyticsSecretKey(cfg.id))
    if (!key) throw new Error('La clé d’accès Google n’est pas enregistrée sur ce poste : importez-la dans « Outils connectés ».')
    return new GoogleAnalytics(parseServiceAccount(key), propertyId, (input, init) => net.fetch(input as string, init))
  }
  h('analytics:account', async (id: string) => {
    const key = await vault().get(analyticsSecretKey(id))
    return key ? parseServiceAccount(key).client_email : null
  })
  h('analytics:importKey', async (id: string) => {
    const r = await dialog.showOpenDialog(win!, { title: 'Clé du compte de service Google', filters: [{ name: 'Clé Google', extensions: ['json'] }], properties: ['openFile'] })
    if (r.canceled || !r.filePaths[0]) return null
    try {
      const key = parseServiceAccount(await fs.readFile(r.filePaths[0], 'utf8'))
      await vault().set(analyticsSecretKey(id), JSON.stringify({ type: 'service_account', ...key }))
      return { ok: true, message: 'Clé chiffrée et enregistrée sur ce poste.', account: key.client_email }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })
  h('analytics:deleteKey', (id: string) => vault().delete(analyticsSecretKey(id)))
  h('analytics:test', async (cfg: AnalyticsConfig) => {
    try {
      const views = await (await analyticsClient(cfg)).test()
      return { ok: true, message: `Connexion réussie : ${views.toLocaleString('fr-FR')} page${views > 1 ? 's vues' : ' vue'} sur les 7 derniers jours.` }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })
  h('analytics:applyTag', duringProject(async () => {
    try {
      const { site } = await activeSite()
      const connector = await connectorFor(site)
      if (!(connector instanceof StaticConnector)) throw new Error('L’éditeur ne peut pas modifier l’en-tête des pages de ce site.')
      const n = await connector.applyAudienceTag()
      const pages = `${n} page${n > 1 ? 's' : ''} déjà publiée${n > 1 ? 's' : ''}`
      return { ok: true, message: connector.audienceTag ? `Balise installée sur ${pages} et sur toutes les suivantes.` : `Balise retirée de ${pages}.` }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  }))
  h('analytics:saveWordPressPlugin', async () => {
    const tag = (await need().store.getConfig()).analytics?.tag
    if (!tag) throw new Error('Enregistrez d’abord l’ID de mesure.')
    const r = await dialog.showSaveDialog(win!, { defaultPath: 'mesure-audience-editeur.zip', filters: [{ name: 'Extension WordPress', extensions: ['zip'] }] })
    if (r.canceled || !r.filePath) return false
    await fs.writeFile(r.filePath, wordpressPlugin(tag))
    return true
  })
  h('analytics:readTags', async (url: string) => {
    try {
      if (!/^https?:\/\//i.test(url)) throw new Error('Indiquez une adresse complète, qui commence par https://.')
      if (!(await consent().check(url, 'tags'))) throw new Error('Lecture du site refusée : rien n’a été téléchargé.')
      return { ok: true, tags: await readPageTags(url, (i, init) => net.fetch(i as string, init), USER_AGENT) }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })
  h('analytics:report', async (days: AnalyticsPeriod) => {
    try {
      const cfg = (await need().store.getConfig()).analytics
      if (!cfg?.propertyId) throw new Error('Google Analytics n’est pas branché.')
      if (!ANALYTICS_PERIODS.includes(days)) throw new Error('Période inconnue.')
      return { ok: true, report: await (await analyticsClient(cfg)).report(days) }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })

  // ---------- Assistant IA (MCP) ----------
  h('mcp:status', () => mcp.status())
  h('mcp:setEnabled', (enabled: boolean) => mcp.setEnabled(enabled))
  h('mcp:setPort', (port: number) => mcp.setPort(port))
  h('mcp:regenerateToken', () => mcp.regenerateToken())
  h('mcp:installDesktop', () => mcp.installInClaudeDesktop(app.getPath('appData')))
  h('mcp:showDesktopConfig', async () => {
    const dir = join(app.getPath('appData'), 'Claude')
    const file = join(dir, 'claude_desktop_config.json')
    try {
      await fs.access(file)
      shell.showItemInFolder(file)
    } catch {
      await shell.openPath(dir)
    }
  })

  // ---------- Autorisations ----------
  h('consent:list', () => consent().remembered())
  h('consent:forget', (origin: string) => consent().forget(origin))

  // ---------- Divers ----------
  h('dialog:pickPath', async (kind: 'folder' | 'file') => {
    const r = await dialog.showOpenDialog(win!, { properties: kind === 'folder' ? ['openDirectory', 'createDirectory'] : ['openFile'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  })
  h('shell:open', (url: string) => (/^https?:\/\//.test(url) ? shell.openExternal(url) : undefined))
}

function registerMediaProtocol() {
  protocol.handle('edmedia', async (req) => {
    try {
      const u = new URL(req.url)
      if (u.host === 'preview') {
        const html = previewCache.get(u.pathname.replace(/^\/+/, ''))
        return new Response(html ?? 'Aperçu expiré', { status: html ? 200 : 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      }
      const id = u.pathname.replace(/^\/+/, '')
      const fmtName = u.searchParams.get('f') ?? undefined
      const { store, library } = need()
      const fmt = fmtName ? (await store.getConfig()).mediaFormats.find((f) => f.name === fmtName) : undefined
      const v = await library.variant(id, fmt)
      return net.fetch(pathToFileURL(v.path).href)
    } catch {
      return new Response('Média introuvable', { status: 404 })
    }
  })
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'Éditeur de pages',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true, nodeIntegration: false }
  })
  win.setMenuBarVisibility(false)
  // Liens externes : navigateur du système, jamais dans l'éditeur.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) await win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(async () => {
  registerMediaProtocol()
  registerIpc()
  try {
    const last = (await fs.readFile(userFile('dernier-projet.txt'), 'utf8')).trim()
    if (last) await setProject(await ProjectStore.open(last))
  } catch {
    /* premier lancement */
  }
  await createWindow()
  startAutoUpdate(() => win)
  await mcp.init().catch((e: Error) => console.error(`Serveur MCP : ${e.message}`))
})

app.on('window-all-closed', () => {
  scheduler?.stop()
  void mcp.stop()
  app.quit()
})

