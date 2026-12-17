// Autorisation avant toute analyse d'un site (reprise de contenus, capture du gabarit).
// Demandée à chaque fois, sauf si l'utilisateur a coché « Se souvenir de ma réponse pour ce site ».
import { promises as fs } from 'node:fs'
import { writeJsonAtomic } from './project/store'

export type ConsentDecision = 'allow' | 'deny'
export type ConsentPurpose = 'import' | 'template'

export interface ConsentPrompt {
  origin: string
  purpose: ConsentPurpose
}

export type AskFn = (p: ConsentPrompt) => Promise<{ allow: boolean; remember: boolean }>

export class ConsentManager {
  constructor(
    private file: string,
    private ask: AskFn
  ) {}

  async remembered(): Promise<Record<string, ConsentDecision>> {
    try {
      return JSON.parse(await fs.readFile(this.file, 'utf8'))
    } catch {
      return {}
    }
  }

  async forget(origin: string): Promise<void> {
    const all = await this.remembered()
    delete all[origin]
    await writeJsonAtomic(this.file, all)
  }

  /** Renvoie true si l'analyse du site est autorisée. */
  async check(url: string, purpose: ConsentPurpose): Promise<boolean> {
    const origin = new URL(url).origin
    const all = await this.remembered()
    if (all[origin]) return all[origin] === 'allow'
    const answer = await this.ask({ origin, purpose })
    if (answer.remember) {
      all[origin] = answer.allow ? 'allow' : 'deny'
      await writeJsonAtomic(this.file, all)
    }
    return answer.allow
  }
}
