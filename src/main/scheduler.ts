// Planificateur local : publie les contenus programmés quand la plateforme ne sait pas le faire.
// Ne fonctionne que si l'éditeur est ouvert (décision validée) ; au démarrage, les échéances passées sont rattrapées.
import type { Content } from '@shared/model'

export interface SchedulerDeps {
  listContents(): Promise<Content[]>
  /** true si le site du contenu programme lui-même (rien à faire localement). */
  siteSchedules(): boolean
  publish(contentId: string): Promise<void>
  unpublish(contentId: string): Promise<void>
  onError(contentId: string, err: Error): void
  now?: () => Date
}

export class LocalScheduler {
  private timer?: ReturnType<typeof setInterval>
  private running = false

  constructor(private deps: SchedulerDeps) {}

  start(intervalMs = 30_000) {
    this.stop()
    void this.tick()
    this.timer = setInterval(() => void this.tick(), intervalMs)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  /** Une passe : publie ce qui est échu. Renvoie les identifiants traités. */
  async tick(): Promise<string[]> {
    if (this.running) return []
    this.running = true
    const done: string[] = []
    try {
      const now = (this.deps.now ?? (() => new Date()))().toISOString()
      for (const c of await this.deps.listContents()) {
        try {
          if (c.status === 'scheduled' && c.publishAt && c.publishAt <= now && !this.deps.siteSchedules()) {
            await this.deps.publish(c.id)
            done.push(c.id)
          } else if (c.status === 'published' && c.unpublishAt && c.unpublishAt <= now) {
            await this.deps.unpublish(c.id)
            done.push(c.id)
          }
        } catch (e) {
          this.deps.onError(c.id, e as Error)
        }
      }
    } finally {
      this.running = false
    }
    return done
  }
}
