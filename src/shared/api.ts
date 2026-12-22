// Interface exposée par le processus principal à l'interface (via preload, window.api).
import type { Content, ContentType, Media, ProjectConfig, SiteConfig, Taxonomy } from './model'
import type { Issue } from './blocks'
import type { FormDefinition } from './forms'
import type { FoundTags } from './audienceTag'
import type { AnalyticsConfig, AnalyticsPeriod, AnalyticsReport } from './analytics'

export interface VersionInfo {
  file: string
  savedAt: string
  label?: string
  published: boolean
  title: string
}

export interface RemoteItemDto {
  id: string
  type: ContentType
  title: string
  status: string
  url?: string
  modifiedAt?: string
  date?: string
  localId?: string
}

export type PublishResultDto =
  | { kind: 'published'; content: Content; url?: string }
  | { kind: 'scheduled-remote'; content: Content }
  | { kind: 'scheduled-local'; content: Content; warning: string }
  | { kind: 'invalid'; issues: Issue[] }
  | { kind: 'conflict'; local: Content; remoteModifiedAt: string; knownModifiedAt?: string }
  | { kind: 'error'; message: string; step?: string }

export interface CapabilitiesDto {
  contentTypes: ContentType[]
  taxonomies: boolean
  remoteDrafts: boolean
  scheduling: boolean
  outputs: ('html' | 'blocks')[]
  preview: boolean
  pull: boolean
}

export interface ImportReportDto {
  imported: { url: string; contentId: string; title: string }[]
  toCheck: { url: string; reason: string }[]
  missingImages: { page: string; src: string }[]
  skipped: { url: string; reason: string }[]
}

/** Serveur MCP de l'éditeur : permet à une IA (Claude, Cursor…) de lire et rédiger dans le projet. */
export interface McpStatusDto {
  enabled: boolean
  running: boolean
  port: number
  url: string
  token: string
  /** Message d'erreur au démarrage (port occupé…). */
  error?: string
  /** Bloc « mcpServers » à coller dans la configuration de Claude Desktop (passerelle stdio). */
  desktopConfig: string
  /** Configuration pour les clients qui se connectent en HTTP (Claude Code, Cursor, VS Code…). */
  httpConfig: string
  /** Commande Claude Code. */
  cliCommand: string
}

/** Mises à jour de l'éditeur (releases GitHub publiées). */
export interface UpdateStatusDto {
  currentVersion: string
  /** Faux dans l'application lancée en développement. */
  enabled: boolean
  autoCheck: boolean
  state: 'disabled' | 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'error'
  available?: { version: string; notes: string; date?: string }
  percent?: number
  lastCheck?: string
  error?: string
  /** Version que l'utilisateur a choisi d'ignorer. */
  skippedVersion?: string
}

export interface EditorApi {
  project: {
    current(): Promise<{ root: string; config: ProjectConfig } | null>
    create(): Promise<{ root: string; config: ProjectConfig } | null>
    open(): Promise<{ root: string; config: ProjectConfig } | null>
    saveConfig(cfg: ProjectConfig): Promise<void>
  }
  contents: {
    list(): Promise<Content[]>
    get(id: string): Promise<Content>
    save(c: Content, label?: string): Promise<Content>
    autosave(c: Content): Promise<Content>
    remove(id: string): Promise<void>
    duplicate(id: string): Promise<Content>
    versions(id: string): Promise<VersionInfo[]>
    version(id: string, file: string): Promise<Content>
    restore(id: string, file: string): Promise<Content>
    exportJson(id: string): Promise<boolean>
    importJson(): Promise<Content | null>
    exportPdf(c: Content): Promise<boolean>
    exportHtml(c: Content): Promise<boolean>
    /** Une version de l'historique en page HTML de relecture. */
    exportVersionHtml(id: string, file: string): Promise<boolean>
    exportIcs(): Promise<boolean>
    backup(): Promise<boolean>
  }
  taxonomies: {
    list(): Promise<Taxonomy[]>
    save(t: Taxonomy): Promise<Taxonomy>
    remove(id: string): Promise<void>
    merge(fromId: string, intoId: string): Promise<void>
  }
  media: {
    list(): Promise<Media[]>
    importDialog(folder?: string): Promise<{ imported: Media[]; errors: string[] }>
    importPaths(paths: string[], folder?: string): Promise<{ imported: Media[]; errors: string[] }>
    update(id: string, patch: Partial<Pick<Media, 'alt' | 'caption' | 'credit' | 'folder' | 'focalPoint'>>): Promise<Media>
    replace(id: string): Promise<Media | null>
    remove(id: string): Promise<void>
    url(m: Media, format?: string): string
  }
  preview: {
    render(c: Content, mode: 'template' | 'generic'): Promise<{ html: string; hasTemplate: boolean; url: string }>
    captureTemplate(type: ContentType, url: string, selector?: string): Promise<{ ok: boolean; message: string }>
    openNative(c: Content): Promise<{ ok: boolean; message: string; content?: Content }>
  }
  sites: {
    /** Chiffre et range le secret de l'outil dans le coffre du poste (DPAPI). Jamais dans le dossier de projet. */
    setSecret(siteId: string, secret: string): Promise<void>
    deleteSecret(siteId: string): Promise<void>
    hasSecret(siteId: string): Promise<boolean>
    /** Teste l'accès ; `draft` permet de tester la configuration en cours de saisie. */
    test(siteId: string, draft?: SiteConfig): Promise<{ ok: boolean; message: string; account?: string; capabilities?: CapabilitiesDto }>
    capabilities(): Promise<CapabilitiesDto | null>
    listRemote(type: ContentType): Promise<RemoteItemDto[]>
    pull(type: ContentType, remoteId: string): Promise<Content>
  }
  publish: {
    run(req: { contentId: string; status: 'draft' | 'scheduled' | 'published'; publishAt?: string; force?: boolean }): Promise<PublishResultDto>
    unpublish(contentId: string): Promise<{ ok: boolean; message: string; content?: Content }>
  }
  importer: {
    discover(siteUrl: string): Promise<{ ok: boolean; urls: string[]; message?: string }>
    run(opts: { urls: string[]; type: 'article' | 'page'; selector?: string }): Promise<{ ok: boolean; report?: ImportReportDto; message?: string }>
  }
  consent: {
    /** Sites que l'utilisateur a autorisé l'éditeur à lire. */
    list(): Promise<Record<string, { allowedAt: string; purpose: 'import' | 'template' | 'pull' | 'tags' }>>
    forget(origin: string): Promise<void>
  }
  pickPath(kind: 'folder' | 'file'): Promise<string | null>
  /** Formulaires (B07). */
  forms: {
    list(): Promise<FormDefinition[]>
    save(f: FormDefinition): Promise<FormDefinition>
    remove(id: string): Promise<void>
    /** Contenus qui insèrent ce formulaire. */
    usage(id: string): Promise<{ id: string; title: string }[]>
    /** Définition complète en .json, à transmettre à la personne qui gère le traitement sur le site. */
    exportJson(id: string): Promise<boolean>
  }
  /** Menu de navigation du site (B05). */
  menu: {
    siteMenus(): Promise<{ ok: boolean; menus?: { id: string; name: string }[]; message?: string }>
    sync(): Promise<{ ok: boolean; message: string }>
  }
  /** Statistiques Google Analytics (lecture seule). La clé d'accès ne sort jamais du processus principal. */
  analytics: {
    /** Adresse du compte de service dont la clé est sur ce poste, ou null. */
    account(id: string): Promise<string | null>
    /** Choisit le fichier .json de la clé et le range dans le coffre ; null si annulé. */
    importKey(id: string): Promise<{ ok: boolean; message: string; account?: string } | null>
    deleteKey(id: string): Promise<void>
    /** Teste la configuration en cours de saisie. */
    test(cfg: AnalyticsConfig): Promise<{ ok: boolean; message: string }>
    /** Export statique : pose la balise enregistrée sur les pages déjà publiées, ou la retire si elle n'est plus réglée. */
    applyTag(): Promise<{ ok: boolean; message: string }>
    /** Enregistre l'extension WordPress (.zip) qui pose la balise. */
    saveWordPressPlugin(): Promise<boolean>
    /** Balises de suivi présentes sur une page du site. */
    readTags(url: string): Promise<{ ok: true; tags: FoundTags } | { ok: false; message: string }>
    report(days: AnalyticsPeriod): Promise<{ ok: true; report: AnalyticsReport } | { ok: false; message: string }>
  }
  mcp: {
    status(): Promise<McpStatusDto>
    setEnabled(enabled: boolean): Promise<McpStatusDto>
    setPort(port: number): Promise<McpStatusDto>
    regenerateToken(): Promise<McpStatusDto>
    /** Ajoute l'éditeur dans %APPDATA%\Claude\claude_desktop_config.json (autres réglages gardés, copie .bak). */
    installDesktop(): Promise<{ ok: boolean; message: string; path: string }>
    /** Ouvre le dossier de configuration de Claude Desktop dans l'Explorateur. */
    showDesktopConfig(): Promise<void>
  }
  updates: {
    status(): Promise<UpdateStatusDto>
    check(): Promise<UpdateStatusDto>
    download(): Promise<UpdateStatusDto>
    install(): Promise<void>
    setAutoCheck(on: boolean): Promise<UpdateStatusDto>
    skip(version: string): Promise<UpdateStatusDto>
  }
  /** external-change : un élément a été modifié hors de l'écran (assistant IA) ; message JSON { what, id }.
   *  update : état des mises à jour, message JSON UpdateStatusDto. */
  on(channel: 'progress' | 'scheduler' | 'notice' | 'external-change' | 'update', fn: (msg: string) => void): () => void
}

export type { SiteConfig }
