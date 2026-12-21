// Logique des mises à jour de l'éditeur, sans dépendance directe à Electron (testable).
// Principe : l'éditeur vérifie les releases GitHub publiées ; quand une version plus récente existe,
// il la propose à l'utilisateur, qui choisit de l'installer, d'attendre ou d'ignorer cette version.
// Rien n'est téléchargé ni remplacé sans son accord.
import { promises as fs } from 'node:fs'
import type { UpdateStatusDto } from '@shared/api'

/** Ce que l'on utilise d'electron-updater (autoUpdater). */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: string, fn: (...a: any[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface AskOptions {
  title: string
  message: string
  detail: string
  buttons: string[]
  defaultId: number
  cancelId: number
}

export interface UpdateDeps {
  updater: UpdaterLike
  currentVersion: string
  /** Application installée : sinon (développement) les mises à jour sont désactivées. */
  packaged: boolean
  /** Fichier des préférences de mise à jour (dossier utilisateur du poste). */
  settingsFile: string
  /** Boîte de dialogue ; renvoie l'indice du bouton choisi. */
  ask(o: AskOptions): Promise<number>
  /** Diffuse l'état à l'écran « Mises à jour ». */
  notify(s: UpdateStatusDto): void
  /** Progression du téléchargement dans la barre des tâches (0–1, -1 pour effacer). */
  progress?(ratio: number): void
}

interface Prefs {
  autoCheck: boolean
  skipped?: string
}

const SIX_HEURES = 6 * 60 * 60 * 1000

/** Notes de version GitHub (HTML ou liste) en texte lisible dans une boîte de dialogue. */
export function notesToText(notes: unknown): string {
  const raw = Array.isArray(notes) ? notes.map((n) => (typeof n === 'string' ? n : (n?.note ?? ''))).join('\n') : typeof notes === 'string' ? notes : ''
  return raw
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<\/\s*(p|li|h\d|ul|ol|div)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const court = (t: string, max = 900) => (t.length > max ? `${t.slice(0, max).trimEnd()}…` : t)

export class UpdateManager {
  private status: UpdateStatusDto
  private prefs: Prefs = { autoCheck: true }
  /** Versions déjà proposées pendant cette session (pas de nouvelle fenêtre toutes les 6 heures). */
  private proposed = new Set<string>()
  private manual = false
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(private d: UpdateDeps) {
    this.status = { currentVersion: d.currentVersion, enabled: d.packaged, autoCheck: true, state: d.packaged ? 'idle' : 'disabled' }
  }

  getStatus(): UpdateStatusDto {
    return { ...this.status, autoCheck: this.prefs.autoCheck, skippedVersion: this.prefs.skipped }
  }

  async init(): Promise<void> {
    try {
      this.prefs = { autoCheck: true, ...JSON.parse(await fs.readFile(this.d.settingsFile, 'utf8')) }
    } catch {
      /* premier lancement */
    }
    if (!this.d.packaged) return
    const u = this.d.updater
    // Ne rien télécharger avant l'accord de l'utilisateur.
    u.autoDownload = false
    u.autoInstallOnAppQuit = true

    u.on('checking-for-update', () => this.set({ state: 'checking', error: undefined }))
    u.on('update-not-available', () => {
      this.set({ state: 'up-to-date', lastCheck: new Date().toISOString(), available: undefined })
      this.manual = false
    })
    u.on('update-available', (info: { version: string; releaseNotes?: unknown; releaseDate?: string }) => {
      const manual = this.manual
      this.manual = false
      this.set({
        state: 'available',
        lastCheck: new Date().toISOString(),
        available: { version: info.version, notes: notesToText(info.releaseNotes), date: info.releaseDate }
      })
      void this.propose(manual)
    })
    u.on('download-progress', (p: { percent: number }) => {
      this.set({ state: 'downloading', percent: Math.round(p.percent) })
      this.d.progress?.(p.percent / 100)
    })
    u.on('update-downloaded', () => {
      this.d.progress?.(-1)
      this.set({ state: 'downloaded', percent: 100 })
      void this.proposeRestart()
    })
    u.on('error', (e: Error) => {
      this.d.progress?.(-1)
      const manual = this.manual
      this.manual = false
      // Hors ligne ou dépôt inaccessible : silencieux en vérification automatique, affiché à l'écran.
      const wasDownloading = this.status.state === 'downloading'
      this.set({ state: 'error', error: messageErreur(e, wasDownloading) })
      if (manual || wasDownloading) void this.d.ask({ title: 'Mise à jour', message: 'La mise à jour n’a pas abouti.', detail: messageErreur(e, wasDownloading), buttons: ['OK'], defaultId: 0, cancelId: 0 })
    })

    if (this.prefs.autoCheck) void this.check(false)
    this.timer = setInterval(() => {
      if (this.prefs.autoCheck && ['idle', 'up-to-date', 'error', 'available'].includes(this.status.state)) void this.check(false)
    }, SIX_HEURES)
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
  }

  /** Vérifie maintenant. manual : demandé par l'utilisateur (propose même une version ignorée, signale « à jour »). */
  async check(manual = true): Promise<UpdateStatusDto> {
    if (!this.d.packaged) return this.getStatus()
    if (this.status.state === 'downloading' || this.status.state === 'downloaded') return this.getStatus()
    this.manual = manual
    try {
      await this.d.updater.checkForUpdates()
    } catch {
      /* déjà signalé par l'événement « error » */
    }
    return this.getStatus()
  }

  /** L'utilisateur accepte : télécharger la nouvelle version (l'installation demandera le redémarrage). */
  async download(): Promise<UpdateStatusDto> {
    if (this.status.state !== 'available') return this.getStatus()
    this.set({ state: 'downloading', percent: 0, error: undefined })
    try {
      await this.d.updater.downloadUpdate()
    } catch {
      /* signalé par « error » */
    }
    return this.getStatus()
  }

  /** Remplace la version actuelle : ferme l'éditeur, installe et le relance. */
  install(): void {
    if (this.status.state === 'downloaded') this.d.updater.quitAndInstall(false, true)
  }

  async setAutoCheck(on: boolean): Promise<UpdateStatusDto> {
    this.prefs.autoCheck = on
    await this.save()
    this.notifyAll()
    return this.getStatus()
  }

  /** Ne plus proposer cette version (une version suivante sera proposée). */
  async skip(version: string): Promise<UpdateStatusDto> {
    this.prefs.skipped = version
    await this.save()
    this.notifyAll()
    return this.getStatus()
  }

  private async propose(manual: boolean): Promise<void> {
    const a = this.status.available
    if (!a) return
    if (!manual && (this.prefs.skipped === a.version || this.proposed.has(a.version))) return
    this.proposed.add(a.version)
    const notes = a.notes ? `\n\nNouveautés :\n${court(a.notes)}` : ''
    const r = await this.d.ask({
      title: 'Nouvelle version disponible',
      message: `La version ${a.version} de l’éditeur est disponible (vous avez la ${this.d.currentVersion}).`,
      detail: `Voulez-vous remplacer votre version par la nouvelle ? Vos projets et vos réglages sont conservés.${notes}`,
      buttons: ['Installer la nouvelle version', 'Plus tard', 'Ignorer cette version'],
      defaultId: 0,
      cancelId: 1
    })
    if (r === 0) await this.download()
    else if (r === 2) await this.skip(a.version)
  }

  private async proposeRestart(): Promise<void> {
    const v = this.status.available?.version ?? ''
    const r = await this.d.ask({
      title: 'Mise à jour prête',
      message: `La version ${v} est téléchargée.`,
      detail: 'Redémarrer maintenant pour l’installer ? Vos contenus sont enregistrés automatiquement. Sinon, elle s’installera à la prochaine fermeture de l’éditeur.',
      buttons: ['Redémarrer maintenant', 'À la fermeture'],
      defaultId: 0,
      cancelId: 1
    })
    if (r === 0) this.install()
  }

  private set(patch: Partial<UpdateStatusDto>): void {
    this.status = { ...this.status, ...patch }
    this.notifyAll()
  }

  private notifyAll(): void {
    this.d.notify(this.getStatus())
  }

  private async save(): Promise<void> {
    await fs.writeFile(this.d.settingsFile, JSON.stringify(this.prefs, null, 2), 'utf8')
  }
}

function messageErreur(e: Error, downloading: boolean): string {
  const m = String(e?.message ?? e)
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|net::ERR_/i.test(m)) return 'Pas de connexion à GitHub. Vérifiez la connexion internet du poste et réessayez.'
  if (/latest\.yml|404/i.test(m)) return 'Aucune version publiée n’a été trouvée sur GitHub pour le moment.'
  return downloading ? `Le téléchargement a échoué : ${m.split('\n')[0]}` : `La vérification a échoué : ${m.split('\n')[0]}`
}
