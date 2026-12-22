// Export statique (lot 1) : fichiers HTML + médias dans un dossier local, puis dépôt optionnel par SFTP et/ou Git (lot 2).
import { promises as fs } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import type { Content, ContentType, RemoteRef, Taxonomy } from '@shared/model'
import { escapeHtml, slugify } from '@shared/util'
import { AUDIENCE_FILE, audienceTagJs, setAudienceScript, type AudienceTag } from '@shared/audienceTag'
import type { Capabilities, Connector, ConnectorContext, MediaUpload, MenuItemOut, OutgoingContent, PulledContent, PushOptions, RemoteItem } from './types'
import { ConnectorError } from './types'
import { writeJsonAtomic } from '../project/store'
import { GitPublisher, type GitRunner, type GitSettings } from './git'

export interface StaticSettings {
  /** Dossier local où le site est généré. */
  outDir: string
  /** Adresse publique du site, pour les liens absolus (Open Graph, flux .ics). */
  publicBaseUrl?: string
  sftp?: { host: string; port?: number; username: string; remoteDir: string; privateKeyPath?: string }
  /** Dépôt Git : le dossier de génération devient un dépôt, chaque publication fait un commit et l'envoie. */
  git?: GitSettings
  /** Dossiers par type. */
  paths?: Partial<Record<ContentType, string>>
}

export interface SftpLike {
  connect(opts: Record<string, unknown>): Promise<unknown>
  mkdir(path: string, recursive?: boolean): Promise<unknown>
  put(src: string | Buffer, dst: string): Promise<unknown>
  delete(path: string, notFoundOk?: boolean): Promise<unknown>
  end(): Promise<unknown>
}

interface ManifestEntry {
  type: ContentType
  title: string
  file: string
  url: string
  modifiedAt: string
  publishedAt: string
}
type Manifest = Record<string, ManifestEntry>

const DEFAULT_PATHS: Record<ContentType, string> = { article: 'actualites', page: '', event: 'agenda' }

export class StaticConnector implements Connector {
  private git?: GitPublisher
  /** Balise de suivi à poser sur chaque page (réglage du projet). */
  audienceTag?: AudienceTag

  constructor(
    private s: StaticSettings,
    private secret: string | undefined,
    private ctx: ConnectorContext,
    /** Habille le HTML du contenu dans la page complète (gabarit capturé ou générique). */
    private wrap: (out: OutgoingContent) => Promise<string>,
    private sftpFactory?: () => Promise<SftpLike>,
    gitRunner?: GitRunner
  ) {
    if (s.git) this.git = new GitPublisher(s.outDir, s.git, gitRunner)
  }

  describe(): Capabilities {
    return { contentTypes: ['article', 'page', 'event'], taxonomies: false, remoteDrafts: false, scheduling: false, outputs: ['html'], preview: false, pull: false }
  }

  private manifestPath() {
    return join(this.s.outDir, '.editeur-manifest.json')
  }
  private async manifest(): Promise<Manifest> {
    try {
      return JSON.parse(await fs.readFile(this.manifestPath(), 'utf8'))
    } catch {
      return {}
    }
  }

  private relPathFor(c: Content): string {
    const base = this.s.paths?.[c.type] ?? DEFAULT_PATHS[c.type]
    const slug = slugify(c.slug || c.title) || c.id
    const locale = c.locale && c.translations && Object.keys(c.translations).length ? `${c.locale}/` : ''
    // Page d'accueil (B10) : à la racine du site (ou de la langue).
    if (c.type === 'page' && c.home) return posix.join(locale || '.', 'index.html')
    return posix.join(locale + base, slug, 'index.html')
  }

  private publicUrl(rel: string): string {
    const dir = rel.replace(/index\.html$/, '')
    return (this.s.publicBaseUrl ?? '').replace(/\/+$/, '') + '/' + dir
  }

  private async withSftp<T>(fn: (c: SftpLike) => Promise<T>): Promise<T | undefined> {
    if (!this.s.sftp) return undefined
    if (!this.sftpFactory) throw new ConnectorError('Client SFTP indisponible.')
    const client = await this.sftpFactory()
    const cfg = this.s.sftp
    try {
      const opts: Record<string, unknown> = { host: cfg.host, port: cfg.port ?? 22, username: cfg.username }
      if (cfg.privateKeyPath) {
        opts.privateKey = await fs.readFile(cfg.privateKeyPath)
        if (this.secret) opts.passphrase = this.secret
      } else opts.password = this.secret
      await client.connect(opts)
      return await fn(client)
    } catch (e) {
      throw new ConnectorError(`Dépôt SFTP sur ${cfg.host} impossible : ${(e as Error).message}`, 'Dépôt SFTP')
    } finally {
      await client.end().catch(() => undefined)
    }
  }

  private async writeLocalAndUpload(rel: string, data: Buffer | string) {
    const abs = join(this.s.outDir, rel)
    await fs.mkdir(dirname(abs), { recursive: true })
    await fs.writeFile(abs, data)
    await this.withSftp(async (c) => {
      const remote = posix.join(this.s.sftp!.remoteDir, rel)
      await c.mkdir(posix.dirname(remote), true)
      await c.put(abs, remote)
    })
  }

  async connect() {
    await fs.mkdir(this.s.outDir, { recursive: true })
    await this.withSftp(async (c) => c.mkdir(this.s.sftp!.remoteDir, true))
    await this.git?.prepare()
    return { account: this.s.sftp ? `${this.s.sftp.username}@${this.s.sftp.host}` : this.s.git?.remote || this.s.outDir }
  }

  async listRemote(type: ContentType): Promise<RemoteItem[]> {
    const m = await this.manifest()
    return Object.entries(m)
      .filter(([, e]) => e.type === type)
      .map(([id, e]) => ({ id, type, title: e.title, status: 'published' as const, url: e.url, modifiedAt: e.modifiedAt, date: e.publishedAt }))
  }

  async pull(): Promise<PulledContent> {
    throw new ConnectorError("L'export statique ne permet pas de récupérer un contenu : partagez-le par fichier .json.")
  }

  async uploadMedia(file: MediaUpload): Promise<RemoteRef> {
    const rel = posix.join('medias', file.fileName)
    await this.writeLocalAndUpload(rel, await fs.readFile(file.path))
    return { id: rel, url: (this.s.publicBaseUrl ? this.s.publicBaseUrl.replace(/\/+$/, '') : '') + '/' + rel, hash: file.sha256 }
  }

  async upsertTaxonomy(term: Taxonomy): Promise<RemoteRef> {
    return { id: term.slug }
  }

  /** Écrit les fichiers communs (styles et script des blocs). */
  async writeAssets(css: string, js: string) {
    await this.writeLocalAndUpload('assets/editeur-blocs.css', css)
    await this.writeLocalAndUpload('assets/editeur-blocs.js', js)
  }

  /** Page avec la balise de suivi, si elle est réglée. L'adresse du fichier est relative : le site peut être dans un sous-dossier. */
  private withAudience(rel: string, html: string): string {
    return setAudienceScript(html, posix.relative(posix.dirname(rel), AUDIENCE_FILE), this.audienceTag?.measurementId)
  }
  private async writeAudienceFile() {
    if (this.audienceTag) await this.writeLocalAndUpload(AUDIENCE_FILE, audienceTagJs(this.audienceTag))
  }

  /** Pose ou retire la balise sur les pages déjà publiées, sans toucher à leur contenu. Renvoie le nombre de pages concernées. */
  async applyAudienceTag(): Promise<number> {
    await this.git?.prepare()
    await this.writeAudienceFile()
    const news = posix.join(this.s.paths?.article ?? DEFAULT_PATHS.article, 'index.html')
    let count = 0
    for (const rel of new Set([...Object.values(await this.manifest()).map((e) => e.file), news])) {
      const html = await fs.readFile(join(this.s.outDir, rel), 'utf8').catch(() => undefined)
      if (html === undefined) continue
      count++
      const next = this.withAudience(rel, html)
      if (next !== html) await this.writeLocalAndUpload(rel, next)
    }
    if (!this.audienceTag) await this.removeFile(AUDIENCE_FILE)
    await this.git?.commitAndPush(this.audienceTag ? 'Balise de suivi installée' : 'Balise de suivi retirée')
    return count
  }

  async writeFile(rel: string, data: string | Buffer) {
    await this.writeLocalAndUpload(rel, typeof data === 'string' && rel.endsWith('.html') ? this.withAudience(rel, data) : data)
    await this.git?.commitAndPush(`Mise à jour de ${rel}`)
  }

  async push(out: OutgoingContent, opts: PushOptions): Promise<RemoteRef> {
    if (opts.status === 'draft') throw new ConnectorError("L'export statique ne garde pas de brouillons : partagez le contenu par fichier .json.", 'Publication')
    const c = out.content
    // Récupère d'abord les publications des autres postes (manifeste compris).
    await this.git?.prepare()
    const m = await this.manifest()
    const rel = this.relPathFor(c)
    // Si l'adresse a changé, on retire l'ancien fichier.
    const previous = c.remote?.id ? m[c.id] : undefined
    if (previous && previous.file !== rel) await this.removeFile(previous.file)
    await this.writeAudienceFile()
    await this.writeLocalAndUpload(rel, this.withAudience(rel, await this.wrap(out)))
    const now = new Date().toISOString()
    m[c.id] = { type: c.type, title: c.title, file: rel, url: this.publicUrl(rel), modifiedAt: now, publishedAt: previous?.publishedAt ?? now }
    await writeJsonAtomic(this.manifestPath(), m)
    await this.git?.commitAndPush(`Publication : ${c.title}`)
    return { id: c.id, url: this.publicUrl(rel), modifiedAt: now, publishedAt: m[c.id].publishedAt }
  }

  /**
   * Menu (B05) : écrit menu.json (arborescence) et menu.html (fragment <nav>) à la racine du site,
   * que le gabarit du site inclut à l'endroit de sa navigation.
   */
  async syncMenu(items: MenuItemOut[]): Promise<string> {
    const clean = (nodes: MenuItemOut[]): { label: string; url?: string; children: unknown[] }[] =>
      nodes.map((n) => ({ label: n.label, url: n.url, children: clean(n.children) }))
    const list = (nodes: MenuItemOut[]): string =>
      `<ul>${nodes
        .map((n) => `<li>${n.url ? `<a href="${escapeHtml(n.url)}">${escapeHtml(n.label)}</a>` : `<span>${escapeHtml(n.label)}</span>`}${n.children.length ? list(n.children) : ''}</li>`)
        .join('')}</ul>`
    await this.git?.prepare()
    await this.writeLocalAndUpload('menu.json', JSON.stringify(clean(items), null, 2))
    await this.writeLocalAndUpload('menu.html', `<nav class="ed-menu" aria-label="Menu principal">${list(items)}</nav>\n`)
    await this.git?.commitAndPush('Mise à jour du menu')
    return 'Menu écrit dans menu.json et menu.html à la racine du site.'
  }

  private async removeFile(rel: string) {
    await fs.rm(join(this.s.outDir, rel), { force: true })
    await this.withSftp(async (c) => c.delete(posix.join(this.s.sftp!.remoteDir, rel), true))
  }

  async previewUrl(): Promise<string | undefined> {
    return undefined
  }

  async remoteModifiedAt(_type: ContentType, id: string): Promise<string | undefined> {
    return (await this.manifest())[id]?.modifiedAt
  }

  async unpublish(_type: ContentType, id: string): Promise<void> {
    await this.git?.prepare()
    const m = await this.manifest()
    const e = m[id]
    if (!e) return
    await this.removeFile(e.file)
    delete m[id]
    await writeJsonAtomic(this.manifestPath(), m)
    await this.git?.commitAndPush(`Retrait : ${e.title}`)
  }

  async delete(type: ContentType, id: string): Promise<void> {
    await this.unpublish(type, id)
  }
}
