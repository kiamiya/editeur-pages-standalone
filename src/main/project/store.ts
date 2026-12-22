// Dossier de projet local : un fichier JSON par contenu, médias, 10 dernières versions.
//
// mon-site.editeur/
//   projet.json        configuration (sites, langues, formats, charte) — aucun secret
//   taxonomies.json    catégories et tags
//   formulaires.json   formulaires (définitions seulement : aucune réponse n'est stockée)
//   contenus/<id>.json
//   medias/index.json + fichiers
//   versions/<id>/<horodatage>.json
//   gabarit/           gabarits capturés pour l'aperçu

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Content, ProjectConfig, Taxonomy } from '@shared/model'
import type { FormDefinition } from '@shared/forms'
import { MAX_VERSIONS, newProjectConfig } from '@shared/model'
import { newId, slugify } from '@shared/util'

export interface VersionInfo {
  file: string
  savedAt: string
  label?: string
  published: boolean
  title: string
}

export interface VersionFile {
  savedAt: string
  label?: string
  published: boolean
  content: Content
}

export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await fs.rename(tmp, path)
}

async function readJson<T>(path: string, fallback?: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(path, 'utf8')) as T
  } catch (e) {
    if (fallback !== undefined && (e as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw e
  }
}

let lastStamp = ''
let seq = 0

const SAFE_ID = /^[A-Za-z0-9_-]+$/
function assertId(id: string): string {
  if (!SAFE_ID.test(id)) throw new Error(`Identifiant invalide : ${id}`)
  return id
}

export class ProjectStore {
  private constructor(readonly root: string) {}

  static async create(dir: string, name: string): Promise<ProjectStore> {
    const root = resolve(dir)
    await fs.mkdir(root, { recursive: true })
    const existing = await fs.readdir(root)
    if (existing.includes('projet.json')) throw new Error('Ce dossier contient déjà un projet : choisissez un dossier vide, ou ouvrez ce projet.')
    for (const sub of ['contenus', 'medias', 'versions', 'gabarit']) await fs.mkdir(join(root, sub), { recursive: true })
    await writeJsonAtomic(join(root, 'projet.json'), newProjectConfig(name))
    await writeJsonAtomic(join(root, 'taxonomies.json'), [])
    await writeJsonAtomic(join(root, 'medias', 'index.json'), [])
    return new ProjectStore(root)
  }

  static async open(dir: string): Promise<ProjectStore> {
    const root = resolve(dir)
    try {
      await fs.access(join(root, 'projet.json'))
    } catch {
      throw new Error('Ce dossier ne contient pas de projet (fichier projet.json absent).')
    }
    for (const sub of ['contenus', 'medias', 'versions', 'gabarit']) await fs.mkdir(join(root, sub), { recursive: true })
    return new ProjectStore(root)
  }

  path(...parts: string[]): string {
    return join(this.root, ...parts)
  }

  // ---------- Configuration ----------

  getConfig(): Promise<ProjectConfig> {
    return readJson<ProjectConfig>(this.path('projet.json'))
  }

  async saveConfig(cfg: ProjectConfig): Promise<void> {
    // Garde-fou : aucun secret ne doit atterrir dans projet.json (qui peut être partagé).
    for (const site of cfg.sites) {
      for (const k of Object.keys(site.settings)) {
        if (/password|secret|token|apikey|api_key/i.test(k)) delete site.settings[k]
      }
    }
    await writeJsonAtomic(this.path('projet.json'), cfg)
  }

  // ---------- Contenus ----------

  async listContents(): Promise<Content[]> {
    const files = (await fs.readdir(this.path('contenus'))).filter((f) => f.endsWith('.json'))
    const all = await Promise.all(files.map((f) => readJson<Content>(this.path('contenus', f))))
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async getContent(id: string): Promise<Content> {
    return readJson<Content>(this.path('contenus', `${assertId(id)}.json`))
  }

  async contentExists(id: string): Promise<boolean> {
    try {
      await fs.access(this.path('contenus', `${assertId(id)}.json`))
      return true
    } catch {
      return false
    }
  }

  /** Enregistre un contenu et en garde une version (10 au maximum). */
  async saveContent(content: Content, opts: { label?: string; published?: boolean; skipVersion?: boolean } = {}): Promise<Content> {
    assertId(content.id)
    const saved: Content = { ...content, updatedAt: new Date().toISOString() }
    if (!saved.slug) saved.slug = slugify(saved.title) || saved.id
    await writeJsonAtomic(this.path('contenus', `${saved.id}.json`), saved)
    if (!opts.skipVersion) await this.addVersion(saved, opts.label, opts.published ?? false)
    return saved
  }

  async deleteContent(id: string): Promise<void> {
    await fs.rm(this.path('contenus', `${assertId(id)}.json`), { force: true })
    await fs.rm(this.path('versions', id), { recursive: true, force: true })
  }

  async duplicateContent(id: string): Promise<Content> {
    const src = await this.getContent(id)
    const now = new Date().toISOString()
    const copy = {
      ...structuredClone(src),
      id: newId('c'),
      title: `${src.title} (copie)`,
      slug: `${src.slug}-copie`,
      status: 'draft',
      remote: undefined,
      publishAt: undefined,
      translations: {},
      // Une seule page d'accueil : la copie devient une page ordinaire.
      ...(src.type === 'page' && src.home ? { home: undefined } : {}),
      createdAt: now,
      updatedAt: now
    } as Content
    return this.saveContent(copy, { label: 'Duplication' })
  }

  // ---------- Versions ----------

  private async addVersion(content: Content, label: string | undefined, published: boolean): Promise<void> {
    const dir = this.path('versions', content.id)
    await fs.mkdir(dir, { recursive: true })
    const savedAt = new Date().toISOString()
    // Horodatage + compteur : l'ordre reste exact même pour deux enregistrements dans la même milliseconde.
    seq = savedAt === lastStamp ? seq + 1 : 0
    lastStamp = savedAt
    const file = `${savedAt.replace(/[:.]/g, '-')}_${String(seq).padStart(4, '0')}.json`
    const v: VersionFile = { savedAt, label, published, content }
    await writeJsonAtomic(join(dir, file), v)
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort()
    for (const old of files.slice(0, Math.max(0, files.length - MAX_VERSIONS))) await fs.rm(join(dir, old), { force: true })
  }

  async listVersions(id: string): Promise<VersionInfo[]> {
    const dir = this.path('versions', assertId(id))
    let files: string[]
    try {
      files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json')).sort().reverse()
    } catch {
      return []
    }
    return Promise.all(
      files.map(async (file) => {
        const v = await readJson<VersionFile>(join(dir, file))
        return { file, savedAt: v.savedAt, label: v.label, published: v.published, title: v.content.title }
      })
    )
  }

  async getVersion(id: string, file: string): Promise<Content> {
    return (await this.readVersion(id, file)).content
  }

  /** Version complète : contenu et informations (date, libellé, publiée). */
  async readVersion(id: string, file: string): Promise<VersionFile> {
    if (!/^[\w.-]+\.json$/.test(file)) throw new Error('Version invalide')
    return readJson<VersionFile>(this.path('versions', assertId(id), file))
  }

  async restoreVersion(id: string, file: string): Promise<Content> {
    const current = await this.getContent(id)
    const old = await this.getVersion(id, file)
    // On garde le lien distant actuel : restaurer ne doit pas faire perdre la trace de la publication.
    return this.saveContent({ ...old, remote: current.remote, status: current.status }, { label: 'Restauration' })
  }

  // ---------- Catégories et tags ----------

  listTaxonomies(): Promise<Taxonomy[]> {
    return readJson<Taxonomy[]>(this.path('taxonomies.json'), [])
  }

  async saveTaxonomy(t: Taxonomy): Promise<Taxonomy> {
    const all = await this.listTaxonomies()
    const item = { ...t, slug: t.slug || slugify(t.name) }
    const dup = all.find((x) => x.kind === item.kind && x.id !== item.id && x.slug === item.slug)
    if (dup) throw new Error(`« ${dup.name} » existe déjà.`)
    const i = all.findIndex((x) => x.id === item.id)
    if (i >= 0) all[i] = item
    else all.push(item)
    await writeJsonAtomic(this.path('taxonomies.json'), all)
    return item
  }

  async saveTaxonomies(list: Taxonomy[]): Promise<void> {
    await writeJsonAtomic(this.path('taxonomies.json'), list)
  }

  async deleteTaxonomy(id: string): Promise<void> {
    const all = (await this.listTaxonomies()).filter((t) => t.id !== id)
    await writeJsonAtomic(this.path('taxonomies.json'), all)
    await this.replaceTaxonomyInContents(id, undefined)
  }

  /** Fusionne un tag (ou une catégorie) en double dans un autre, contenus compris. */
  async mergeTaxonomy(fromId: string, intoId: string): Promise<void> {
    const all = await this.listTaxonomies()
    if (!all.some((t) => t.id === intoId)) throw new Error('Cible de fusion introuvable')
    await writeJsonAtomic(
      this.path('taxonomies.json'),
      all.filter((t) => t.id !== fromId)
    )
    await this.replaceTaxonomyInContents(fromId, intoId)
  }

  private async replaceTaxonomyInContents(fromId: string, intoId: string | undefined): Promise<void> {
    const swap = (ids: string[]) => {
      const out = ids.flatMap((x) => (x === fromId ? (intoId ? [intoId] : []) : [x]))
      return [...new Set(out)]
    }
    for (const c of await this.listContents()) {
      if (c.type === 'page') continue
      let changed = false
      const next = { ...c } as Content & { categoryIds: string[]; tagIds?: string[] }
      if (next.categoryIds.includes(fromId)) {
        next.categoryIds = swap(next.categoryIds)
        changed = true
      }
      if (next.type === 'article' && next.tagIds.includes(fromId)) {
        next.tagIds = swap(next.tagIds)
        changed = true
      }
      if (changed) await this.saveContent(next, { skipVersion: true })
    }
  }

  // ---------- Formulaires (B07) ----------

  listForms(): Promise<FormDefinition[]> {
    return readJson<FormDefinition[]>(this.path('formulaires.json'), [])
  }

  async saveForm(f: FormDefinition): Promise<FormDefinition> {
    assertId(f.id)
    const all = await this.listForms()
    const item: FormDefinition = { ...f, slug: slugify(f.slug || f.name) || f.id, updatedAt: new Date().toISOString() }
    const dup = all.find((x) => x.id !== item.id && x.slug === item.slug)
    if (dup) throw new Error(`Un formulaire utilise déjà l’identifiant « ${item.slug} » (${dup.name}).`)
    const i = all.findIndex((x) => x.id === item.id)
    if (i >= 0) all[i] = item
    else all.push(item)
    await writeJsonAtomic(this.path('formulaires.json'), all)
    return item
  }

  async deleteForm(id: string): Promise<void> {
    await writeJsonAtomic(
      this.path('formulaires.json'),
      (await this.listForms()).filter((f) => f.id !== id)
    )
  }

  /** Contenus qui insèrent ce formulaire (avertissement avant suppression). */
  async contentsUsingForm(id: string): Promise<Content[]> {
    const uses = (blocks: Content['blocks']): boolean =>
      blocks.some((b) => (b.type === 'form' && b.props.formId === id) || (b.children ? uses(b.children) : false))
    return (await this.listContents()).filter((c) => uses(c.blocks))
  }

  // ---------- Partage par fichier ----------

  /** Export d'un contenu pour le partager (repli quand le site n'a pas de brouillons distants). */
  async exportContent(id: string): Promise<string> {
    const content = await this.getContent(id)
    return JSON.stringify({ format: 'editeur-pages/contenu', version: 1, content }, null, 2)
  }

  async importContent(json: string): Promise<Content> {
    const data = JSON.parse(json) as { format?: string; content?: Content }
    if (data.format !== 'editeur-pages/contenu' || !data.content) throw new Error("Ce fichier n'est pas un contenu exporté par l'éditeur.")
    const c = data.content
    assertId(c.id)
    return this.saveContent(c, { label: 'Import de fichier' })
  }
}
