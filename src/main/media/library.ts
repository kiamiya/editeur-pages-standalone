// Médiathèque locale (B02, B03, B04, B11) : import, limites, formats imposés, remplacement.
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, extname } from 'node:path'
import sharp from 'sharp'
import type { Media, MediaFormat } from '@shared/model'
import { DOCUMENT_EXTENSIONS, IMAGE_EXTENSIONS, MAX_FILE_BYTES } from '@shared/model'
import { formatBytes, newId } from '@shared/util'
import type { ProjectStore } from '../project/store'
import { writeJsonAtomic } from '../project/store'

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation', txt: 'text/plain', csv: 'text/csv'
}

export class MediaError extends Error {}

export function classify(fileName: string): { kind: 'image' | 'document'; ext: string; mime: string } {
  const ext = extname(fileName).slice(1).toLowerCase()
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(ext)) return { kind: 'image', ext, mime: MIME[ext] }
  if ((DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) return { kind: 'document', ext, mime: MIME[ext] }
  throw new MediaError(`Format non accepté : .${ext}. Images : ${IMAGE_EXTENSIONS.join(', ')}. Documents : ${DOCUMENT_EXTENSIONS.join(', ')}.`)
}

/** Calcule la zone de recadrage qui respecte le point focal. */
export function focalCrop(srcW: number, srcH: number, dstW: number, dstH: number, focal = { x: 0.5, y: 0.5 }) {
  const scale = Math.max(dstW / srcW, dstH / srcH)
  const rw = Math.max(dstW, Math.round(srcW * scale))
  const rh = Math.max(dstH, Math.round(srcH * scale))
  const clamp = (v: number, max: number) => Math.min(Math.max(0, Math.round(v)), max)
  return { resizeW: rw, resizeH: rh, left: clamp(focal.x * rw - dstW / 2, rw - dstW), top: clamp(focal.y * rh - dstH / 2, rh - dstH) }
}

export class MediaLibrary {
  constructor(private store: ProjectStore) {}

  private indexPath() {
    return this.store.path('medias', 'index.json')
  }

  async list(): Promise<Media[]> {
    try {
      return JSON.parse(await fs.readFile(this.indexPath(), 'utf8')) as Media[]
    } catch {
      return []
    }
  }

  private async saveIndex(list: Media[]) {
    await writeJsonAtomic(this.indexPath(), list)
  }

  async get(id: string): Promise<Media | undefined> {
    return (await this.list()).find((m) => m.id === id)
  }

  absolutePath(rel: string): string {
    if (rel.includes('..')) throw new MediaError('Chemin invalide')
    return this.store.path('medias', rel)
  }

  async import(sourcePath: string, opts: { folder?: string; alt?: string } = {}): Promise<Media> {
    const stat = await fs.stat(sourcePath)
    const name = basename(sourcePath)
    if (stat.size > MAX_FILE_BYTES) throw new MediaError(`« ${name} » pèse ${formatBytes(stat.size)} : la limite est de 20 Mo par fichier.`)
    const { kind, ext, mime } = classify(name)
    const buf = await fs.readFile(sourcePath)
    const sha256 = createHash('sha256').update(buf).digest('hex')

    const list = await this.list()
    const same = list.find((m) => m.sha256 === sha256)
    if (same) return same // déjà dans la médiathèque

    const id = newId('m')
    const file = `${id}.${ext}`
    await fs.writeFile(this.absolutePath(file), buf)
    const media: Media = {
      id, kind, file, originalName: name, mime, size: stat.size, alt: opts.alt ?? '', folder: opts.folder,
      sha256, variants: {}, createdAt: new Date().toISOString(), focalPoint: { x: 0.5, y: 0.5 }
    }
    if (kind === 'image' && ext !== 'svg') {
      const meta = await sharp(buf).metadata()
      media.width = meta.width
      media.height = meta.height
    }
    list.push(media)
    await this.saveIndex(list)
    return media
  }

  async update(id: string, patch: Partial<Pick<Media, 'alt' | 'caption' | 'credit' | 'folder' | 'focalPoint'>>): Promise<Media> {
    const list = await this.list()
    const i = list.findIndex((m) => m.id === id)
    if (i < 0) throw new MediaError('Média introuvable')
    const focalChanged = patch.focalPoint && JSON.stringify(patch.focalPoint) !== JSON.stringify(list[i].focalPoint)
    list[i] = { ...list[i], ...patch }
    if (focalChanged) {
      // Les recadrages dépendent du point focal : on les régénérera.
      await this.dropVariants(list[i])
    }
    await this.saveIndex(list)
    return list[i]
  }

  /** Remplace le fichier en gardant l'identifiant : toutes les références dans les contenus restent valides. */
  async replace(id: string, sourcePath: string): Promise<Media> {
    const list = await this.list()
    const i = list.findIndex((m) => m.id === id)
    if (i < 0) throw new MediaError('Média introuvable')
    const stat = await fs.stat(sourcePath)
    if (stat.size > MAX_FILE_BYTES) throw new MediaError('La limite est de 20 Mo par fichier.')
    const { kind, ext, mime } = classify(basename(sourcePath))
    if (kind !== list[i].kind) throw new MediaError('Le fichier de remplacement doit être du même type (image ou document).')
    const buf = await fs.readFile(sourcePath)
    await fs.rm(this.absolutePath(list[i].file), { force: true })
    await this.dropVariants(list[i])
    const file = `${id}.${ext}`
    await fs.writeFile(this.absolutePath(file), buf)
    const m: Media = {
      ...list[i], file, mime, size: stat.size, originalName: basename(sourcePath),
      sha256: createHash('sha256').update(buf).digest('hex'), variants: {}, remote: undefined, remoteVariants: undefined
    }
    if (kind === 'image' && ext !== 'svg') {
      const meta = await sharp(buf).metadata()
      m.width = meta.width
      m.height = meta.height
    }
    list[i] = m
    await this.saveIndex(list)
    return m
  }

  async remove(id: string): Promise<void> {
    const list = await this.list()
    const m = list.find((x) => x.id === id)
    if (!m) return
    await fs.rm(this.absolutePath(m.file), { force: true })
    await this.dropVariants(m)
    await this.saveIndex(list.filter((x) => x.id !== id))
  }

  private async dropVariants(m: Media) {
    for (const rel of Object.values(m.variants)) await fs.rm(this.absolutePath(rel), { force: true })
    m.variants = {}
    m.remoteVariants = undefined
  }

  /**
   * Renvoie le chemin du fichier au format demandé, en le générant si besoin (B11).
   * Les formats ne s'appliquent ni aux SVG, ni aux GIF (animations), ni aux documents.
   */
  async variant(id: string, format: MediaFormat | undefined): Promise<{ path: string; rel: string; width?: number; height?: number; mime: string }> {
    const list = await this.list()
    const m = list.find((x) => x.id === id)
    if (!m) throw new MediaError('Média introuvable')
    const original = { path: this.absolutePath(m.file), rel: m.file, width: m.width, height: m.height, mime: m.mime }
    if (!format || m.kind !== 'image' || /svg|gif/.test(m.mime)) return original

    const existing = m.variants[format.name]
    if (existing) {
      try {
        await fs.access(this.absolutePath(existing))
        return { path: this.absolutePath(existing), rel: existing, width: format.width, height: format.height, mime: existing.endsWith('.webp') ? 'image/webp' : 'image/jpeg' }
      } catch {
        /* régénérer */
      }
    }
    const src = sharp(original.path)
    const meta = await src.metadata()
    let pipeline: ReturnType<typeof sharp>
    if (format.fit === 'cover') {
      const c = focalCrop(meta.width!, meta.height!, format.width, format.height, m.focalPoint)
      pipeline = sharp(original.path).resize(c.resizeW, c.resizeH).extract({ left: c.left, top: c.top, width: format.width, height: format.height })
    } else {
      pipeline = sharp(original.path).resize(format.width, format.height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    }
    // Avec transparence (logos) : webp ; sinon jpeg. La qualité baisse jusqu'à atteindre le poids visé.
    const alpha = meta.hasAlpha || format.fit === 'contain'
    const ext = alpha ? 'webp' : 'jpg'
    let quality = 85
    let out: Buffer
    for (;;) {
      out = alpha ? await pipeline.clone().webp({ quality }).toBuffer() : await pipeline.clone().jpeg({ quality, mozjpeg: true }).toBuffer()
      if (!format.maxKb || out.length <= format.maxKb * 1024 || quality <= 45) break
      quality -= 10
    }
    const rel = `formats/${m.id}-${format.name}.${ext}`
    await fs.mkdir(this.absolutePath('formats'), { recursive: true })
    await fs.writeFile(this.absolutePath(rel), out)
    m.variants[format.name] = rel
    await this.saveIndex(list)
    return { path: this.absolutePath(rel), rel, width: format.width, height: format.height, mime: alpha ? 'image/webp' : 'image/jpeg' }
  }

  async setRemote(id: string, format: string | undefined, remote: Media['remote']): Promise<void> {
    const list = await this.list()
    const m = list.find((x) => x.id === id)
    if (!m) return
    if (format) m.remoteVariants = { ...(m.remoteVariants ?? {}), [format]: remote! }
    else m.remote = remote
    await this.saveIndex(list)
  }
}
