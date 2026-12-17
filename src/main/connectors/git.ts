// Dépôt Git de l'export statique (lot 2) : le dossier de génération est un dépôt Git ; chaque publication y fait un commit
// puis l'envoie au dépôt distant (GitHub, GitLab, Gitea…), qui déclenche en général le déploiement du site (Pages, Netlify…).
// On s'appuie sur le Git installé sur le poste (Git for Windows) : l'authentification passe par son gestionnaire
// d'identifiants, l'éditeur ne stocke donc aucun jeton Git.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { ConnectorError } from './types'

export interface GitSettings {
  /** Adresse du dépôt distant (https://… ou git@…). Vide = dépôt local seulement (commits sans envoi). */
  remote?: string
  /** Branche publiée (par défaut « main »). */
  branch?: string
  /** Auteur des commits, si Git n'en a pas déjà un de configuré sur le poste. */
  authorName?: string
  authorEmail?: string
}

/** Lance une commande git dans un dossier et renvoie sa sortie standard. Injectable pour les tests. */
export type GitRunner = (args: string[], cwd: string) => Promise<string>

export const systemGit: GitRunner = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new Error('Git n’est pas installé sur ce poste (installez Git for Windows).'))
      reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join(' ')))
    })
  })

const NO_REMOTE_BRANCH = /couldn't find remote ref|could not find remote ref|no such ref|did not match any/i

export class GitPublisher {
  constructor(
    private dir: string,
    private s: GitSettings,
    private run: GitRunner = systemGit
  ) {}

  private branch() {
    return this.s.branch?.trim() || 'main'
  }

  private async git(args: string[], step: string): Promise<string> {
    try {
      return await this.run(args, this.dir)
    } catch (e) {
      throw new ConnectorError(`Git : ${(e as Error).message}`, step)
    }
  }

  private async exists(p: string) {
    return fs.stat(p).then(() => true, () => false)
  }

  /** Prépare le dépôt (clonage ou initialisation) et récupère les publications faites depuis d'autres postes. */
  async prepare(): Promise<void> {
    const step = 'Dépôt Git'
    await fs.mkdir(this.dir, { recursive: true })
    if (!(await this.exists(join(this.dir, '.git')))) {
      const empty = (await fs.readdir(this.dir)).length === 0
      if (this.s.remote && empty) {
        await this.git(['clone', this.s.remote, '.'], step)
        await this.git(['checkout', '-B', this.branch()], step)
      } else {
        await this.git(['init'], step)
        await this.git(['checkout', '-B', this.branch()], step)
        if (this.s.remote) await this.git(['remote', 'add', 'origin', this.s.remote], step)
      }
    } else if (this.s.remote) {
      const remotes = (await this.git(['remote'], step)).split(/\s+/).filter(Boolean)
      if (!remotes.includes('origin')) await this.git(['remote', 'add', 'origin', this.s.remote], step)
      else await this.git(['remote', 'set-url', 'origin', this.s.remote], step)
    }
    await this.pull()
  }

  private async pull() {
    if (!this.s.remote) return
    try {
      await this.run(['pull', '--rebase', '--autostash', 'origin', this.branch()], this.dir)
    } catch (e) {
      // Dépôt distant vide ou branche pas encore créée : le premier envoi la créera.
      if (!NO_REMOTE_BRANCH.test((e as Error).message)) throw new ConnectorError(`Git : récupération impossible (${(e as Error).message}).`, 'Dépôt Git')
    }
  }

  /** Enregistre toutes les modifications du dossier dans un commit et l'envoie. Renvoie false s'il n'y avait rien à publier. */
  async commitAndPush(message: string): Promise<boolean> {
    const step = 'Dépôt Git'
    await this.git(['add', '-A'], step)
    if (!(await this.git(['status', '--porcelain'], step)).trim()) return false
    const identity: string[] = []
    const hasEmail = await this.run(['config', 'user.email'], this.dir).then((o) => !!o.trim(), () => false)
    if (this.s.authorName || this.s.authorEmail || !hasEmail)
      identity.push('-c', `user.name=${this.s.authorName || 'Éditeur de pages'}`, '-c', `user.email=${this.s.authorEmail || 'editeur-pages@localhost'}`)
    await this.git([...identity, 'commit', '-m', message], step)
    if (this.s.remote) {
      try {
        await this.run(['push', 'origin', `HEAD:${this.branch()}`], this.dir)
      } catch {
        // Un autre poste a publié entre-temps : on se met à jour puis on renvoie une fois.
        await this.pull()
        await this.git(['push', 'origin', `HEAD:${this.branch()}`], step)
      }
    }
    return true
  }
}
