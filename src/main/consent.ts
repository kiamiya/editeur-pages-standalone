// Autorisation avant toute lecture d'un site (reprise de contenus, capture du gabarit, récupération depuis le site).
// Décision de Kia (17/12/2026) : l'autorisation est demandée à l'utilisateur, dans l'application, la première fois
// qu'il demande de lire un site. Une autorisation donnée est mémorisée pour ce site (révocable dans « Outils connectés ») ;
// un refus n'est pas mémorisé : la question sera reposée à la prochaine demande.
import { promises as fs } from 'node:fs'
import { writeJsonAtomic } from './project/store'

export type ConsentPurpose = 'import' | 'template' | 'pull' | 'tags'

export interface ConsentPrompt {
  origin: string
  purpose: ConsentPurpose
}

export interface ConsentRecord {
  allowedAt: string
  purpose: ConsentPurpose
}

export type AskFn = (p: ConsentPrompt) => Promise<{ allow: boolean }>

export class ConsentManager {
  constructor(
    private file: string,
    private ask: AskFn
  ) {}

  /** Sites autorisés. Les anciens fichiers (« allow » / « deny ») sont relus : seul « allow » vaut autorisation. */
  async remembered(): Promise<Record<string, ConsentRecord>> {
    let raw: Record<string, unknown> = {}
    try {
      raw = JSON.parse(await fs.readFile(this.file, 'utf8'))
    } catch {
      return {}
    }
    const out: Record<string, ConsentRecord> = {}
    for (const [origin, v] of Object.entries(raw)) {
      if (v === 'allow') out[origin] = { allowedAt: '', purpose: 'import' }
      else if (v && typeof v === 'object' && 'allowedAt' in v) out[origin] = v as ConsentRecord
    }
    return out
  }

  async forget(origin: string): Promise<void> {
    const all = await this.remembered()
    delete all[origin]
    await writeJsonAtomic(this.file, all)
  }

  /** Renvoie true si la lecture du site est autorisée ; ne pose la question que si ce site n'a jamais été autorisé. */
  async check(url: string, purpose: ConsentPurpose): Promise<boolean> {
    const origin = new URL(url).origin
    const all = await this.remembered()
    if (all[origin]) return true
    const { allow } = await this.ask({ origin, purpose })
    if (allow) {
      all[origin] = { allowedAt: new Date().toISOString(), purpose }
      await writeJsonAtomic(this.file, all)
    }
    return allow
  }
}
