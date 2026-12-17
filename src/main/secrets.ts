// Coffre des secrets (mots de passe d'application, jetons, mots de passe SFTP).
// Chiffrés avec safeStorage d'Electron, qui s'appuie sur DPAPI sous Windows (lié à la session Windows de l'utilisateur).
// Les secrets ne sont jamais dans le dossier de projet : on peut le partager sans donner ses accès.
import { promises as fs } from 'node:fs'
import { writeJsonAtomic } from './project/store'

export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(enc: Buffer): string
}

export class SecretVault {
  constructor(
    private file: string,
    private cipher: Cipher
  ) {}

  private async all(): Promise<Record<string, string>> {
    try {
      return JSON.parse(await fs.readFile(this.file, 'utf8'))
    } catch {
      return {}
    }
  }

  async set(key: string, value: string): Promise<void> {
    if (!this.cipher.isEncryptionAvailable()) throw new Error('Chiffrement indisponible sur ce poste : le secret n’a pas été enregistré.')
    const all = await this.all()
    all[key] = this.cipher.encryptString(value).toString('base64')
    await writeJsonAtomic(this.file, all)
  }

  async get(key: string | undefined): Promise<string | undefined> {
    if (!key) return undefined
    const enc = (await this.all())[key]
    return enc ? this.cipher.decryptString(Buffer.from(enc, 'base64')) : undefined
  }

  async has(key: string): Promise<boolean> {
    return key in (await this.all())
  }

  async delete(key: string): Promise<void> {
    const all = await this.all()
    delete all[key]
    await writeJsonAtomic(this.file, all)
  }
}
