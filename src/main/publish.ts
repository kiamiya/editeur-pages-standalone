// Orchestration d'une publication : médias, puis catégories et tags, puis contenu.
// En cas d'erreur, rien n'est marqué comme publié et l'utilisateur voit l'étape en cause.

import type { Block, Content, ContentStatus, Media, MediaFormat, ProjectConfig, SiteConfig, Taxonomy } from '@shared/model'
import { mapBlocks, renderBlocks, validateContent, type Issue, type RenderContext, type ResolvedMedia } from '@shared/blocks'
import { stableHash, stripHtml, suggestDescription } from '@shared/util'
import { formForSite, type FormDefinition } from '@shared/forms'
import { isAbsoluteHttpUrl } from '@shared/share'
import type { Connector, OutgoingContent, OutgoingTerm } from './connectors/types'
import { ConnectorError } from './connectors/types'
import type { MediaLibrary } from './media/library'
import type { ProjectStore } from './project/store'

export type PublishResult =
  | { kind: 'published'; content: Content; url?: string }
  | { kind: 'scheduled-remote'; content: Content }
  | { kind: 'scheduled-local'; content: Content; warning: string }
  | { kind: 'invalid'; issues: Issue[] }
  | { kind: 'conflict'; local: Content; remoteModifiedAt: string; knownModifiedAt?: string }

export interface PublishRequest {
  contentId: string
  status: Exclude<ContentStatus, 'archived'>
  publishAt?: string
  /** L'utilisateur a choisi d'écraser la version du site après un conflit. */
  force?: boolean
  /** Appel du planificateur local à l'heure prévue. */
  fromScheduler?: boolean
}

interface MediaUse {
  mediaId: string
  format?: string
}

/** Liste des couples (média, format) utilisés : chaque variante est envoyée une fois. */
export function collectMediaUses(content: Content): MediaUse[] {
  const uses: MediaUse[] = []
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.type === 'image' && b.props.mediaId) uses.push({ mediaId: b.props.mediaId, format: b.props.format })
      if (b.type === 'file' && b.props.mediaId) uses.push({ mediaId: b.props.mediaId })
      if (b.type === 'gallery') b.props.mediaIds.forEach((id) => uses.push({ mediaId: id, format: b.props.format ?? 'galerie' }))
      if (b.type === 'carousel') b.props.items.forEach((it) => it.mediaId && uses.push({ mediaId: it.mediaId, format: b.props.format ?? 'galerie' }))
      if (b.children) walk(b.children)
    }
  }
  walk(content.blocks)
  if (content.type === 'article' && content.coverMediaId) uses.push({ mediaId: content.coverMediaId, format: 'une' })
  if (content.seo.shareImageId) uses.push({ mediaId: content.seo.shareImageId, format: 'une' })
  const seen = new Set<string>()
  return uses.filter((u) => {
    const k = `${u.mediaId}|${u.format ?? ''}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** Empreinte de ce qui est publié : sert à savoir si le contenu local a changé depuis. */
export function publishHash(c: Content): string {
  const { remote: _r, updatedAt: _u, status: _s, ...rest } = c as Content & Record<string, unknown>
  return stableHash(rest)
}

export function localRenderContext(media: Media[], urlOf: (m: Media, format?: string) => string, forms: FormDefinition[] = []): RenderContext {
  const byId = new Map(media.map((m) => [m.id, m]))
  return {
    resolveForm: (id) => forms.find((f) => f.id === id),
    resolveMedia(id, format) {
      const m = byId.get(id)
      if (!m) return undefined
      return { src: urlOf(m, format), alt: m.alt, width: m.width, height: m.height, name: m.originalName, size: m.size, mime: m.mime, caption: m.caption, credit: m.credit }
    }
  }
}

export class Publisher {
  constructor(
    private store: ProjectStore,
    private library: MediaLibrary,
    private site: SiteConfig,
    private connector: Connector,
    private log: (step: string) => void = () => undefined
  ) {}

  async publish(req: PublishRequest): Promise<PublishResult> {
    const cfg = await this.store.getConfig()
    let content = await this.store.getContent(req.contentId)
    const mediaList = await this.library.list()
    const forms = await this.store.listForms()
    const caps = this.connector.describe()

    if (!caps.contentTypes.includes(content.type))
      throw new ConnectorError(`Le site « ${this.site.name} » n'accepte pas ce type de contenu.`, 'Préparation')

    // 1. Contrôles
    const localCtx = localRenderContext(mediaList, (m) => m.file, forms)
    const issues = validateContent({ ...content, status: req.status, publishAt: req.publishAt ?? content.publishAt }, localCtx)
    if (issues.some((i) => i.level === 'error')) return { kind: 'invalid', issues }

    if (req.status === 'draft' && !caps.remoteDrafts)
      throw new ConnectorError("Ce site ne garde pas de brouillons : partagez le contenu par fichier .json.", 'Préparation')

    // 2. Programmation sans support côté plateforme : l'éditeur publiera lui-même, s'il est ouvert.
    if (req.status === 'scheduled' && !caps.scheduling && !req.fromScheduler) {
      if (!req.publishAt) return { kind: 'invalid', issues: [{ level: 'error', message: 'Choisissez une date de publication programmée.' }] }
      content = await this.store.saveContent({ ...content, status: 'scheduled', publishAt: req.publishAt }, { label: 'Programmation locale' })
      return {
        kind: 'scheduled-local',
        content,
        warning: "Ce site ne sait pas programmer : la publication aura lieu à l'heure prévue seulement si l'éditeur est ouvert sur ce poste."
      }
    }
    const effectiveStatus: ContentStatus = req.fromScheduler ? 'published' : req.status

    // 3. Conflits : le site a-t-il été modifié depuis notre dernier échange ?
    if (content.remote?.id && !req.force) {
      this.log('Vérification des modifications sur le site')
      const remoteModifiedAt = await this.connector.remoteModifiedAt(content.type, content.remote.id)
      if (remoteModifiedAt && content.remote.modifiedAt && remoteModifiedAt !== content.remote.modifiedAt)
        return { kind: 'conflict', local: content, remoteModifiedAt, knownModifiedAt: content.remote.modifiedAt }
    }

    // 4. Médias manquants
    const urls = await this.uploadMedia(content, mediaList, cfg)

    // 5. Catégories et tags
    const { categoryIds, tagIds, terms } = await this.syncTaxonomies(content)

    // 6. Contenu
    const remoteCtx: RenderContext = {
      resolveForm: (id) => forms.find((f) => f.id === id),
      page: { title: content.title, url: content.remote?.url },
      resolveMedia: (id, format) => {
        const m = mediaList.find((x) => x.id === id)
        if (!m) return undefined
        const url = urls.get(`${id}|${format ?? ''}`) ?? urls.get(`${id}|`)
        if (!url) return undefined
        const fmt = format ? cfg.mediaFormats.find((f) => f.name === format) : undefined
        const dims = fmt && m.kind === 'image' && !/svg|gif/.test(m.mime) ? { width: fmt.width, height: fmt.height } : { width: m.width, height: m.height }
        return { src: url, alt: m.alt, ...dims, name: m.originalName, size: m.size, mime: m.mime, caption: m.caption, credit: m.credit } satisfies ResolvedMedia
      }
    }
    const html = renderBlocks(content.blocks, remoteCtx)
    const blocksJson = mapBlocks(content.blocks, (b) => withRemoteMedia(b, remoteCtx))
    let remoteParentId: string | undefined
    if (content.type === 'page' && content.parentId) {
      const parent = await this.store.getContent(content.parentId).catch(() => undefined)
      remoteParentId = parent?.remote?.id
    }
    const out: OutgoingContent = {
      content,
      html,
      blocksJson,
      output: caps.outputs.includes(this.site.output) ? this.site.output : caps.outputs[0],
      remoteCategoryIds: categoryIds,
      remoteTagIds: tagIds,
      remoteCoverId: content.type === 'article' && content.coverMediaId ? this.remoteMediaId(content.coverMediaId, 'une', mediaList) : undefined,
      remoteCoverUrl: content.type === 'article' && content.coverMediaId ? urls.get(`${content.coverMediaId}|une`) : undefined,
      remoteParentId,
      menu: content.type === 'page' && content.menu ? { show: content.menu.show, label: content.menu.label?.trim() || content.title, order: content.menu.order } : undefined,
      isHome: content.type === 'page' && !!content.home,
      seo: {
        title: content.seo.title || content.title,
        description: content.seo.description || suggestDescription(content.type === 'article' && content.excerpt ? content.excerpt : stripHtml(html)),
        imageUrl: content.seo.shareImageId ? urls.get(`${content.seo.shareImageId}|une`) : out_cover(content, urls)
      },
      pageUrl: content.remote?.url,
      terms,
      date: req.publishAt ?? content.publishAt ?? content.remote?.publishedAt ?? new Date().toISOString()
    }
    this.log('Envoi du contenu')
    const pushOpts = { status: effectiveStatus, publishAt: req.publishAt ?? content.publishAt }
    let ref = await this.connector.push(out, pushOpts)

    // Partage (B12) : à la première publication, l'adresse publique n'est connue qu'après l'envoi.
    // On renvoie alors le contenu une fois, avec des liens de partage complets.
    if (effectiveStatus === 'published' && hasShareBlock(content.blocks) && !isAbsoluteHttpUrl(content.remote?.url) && isAbsoluteHttpUrl(ref.url)) {
      this.log('Ajout de l’adresse aux liens de partage')
      remoteCtx.page = { title: content.title, url: ref.url }
      const again: OutgoingContent = { ...out, content: { ...content, remote: { ...content.remote, ...ref } }, html: renderBlocks(content.blocks, remoteCtx), pageUrl: ref.url }
      ref = { ...ref, ...(await this.connector.push(again, pushOpts)) }
    }

    const saved = await this.store.saveContent(
      { ...content, status: effectiveStatus, publishAt: req.publishAt ?? content.publishAt, remote: { ...ref, hash: publishHash(content) } },
      { label: effectiveStatus === 'draft' ? 'Brouillon envoyé au site' : effectiveStatus === 'scheduled' ? 'Programmé sur le site' : 'Publié', published: effectiveStatus === 'published' }
    )
    if (effectiveStatus === 'scheduled') return { kind: 'scheduled-remote', content: saved }
    return { kind: 'published', content: saved, url: ref.url }
  }

  private remoteMediaId(mediaId: string, format: string | undefined, list: Media[]): string | undefined {
    const m = list.find((x) => x.id === mediaId)
    if (!m) return undefined
    return (format && m.remoteVariants?.[format]?.id) || m.remote?.id
  }

  private async uploadMedia(content: Content, list: Media[], cfg: ProjectConfig): Promise<Map<string, string>> {
    const urls = new Map<string, string>()
    for (const use of collectMediaUses(content)) {
      const m = list.find((x) => x.id === use.mediaId)
      if (!m) throw new ConnectorError('Un média utilisé est introuvable dans la médiathèque.', 'Envoi des médias')
      const format: MediaFormat | undefined = use.format ? cfg.mediaFormats.find((f) => f.name === use.format) : undefined
      const v = await this.library.variant(m.id, format)
      const appliesFormat = v.rel !== m.file
      const key = `${m.id}|${use.format ?? ''}`
      const known = appliesFormat ? m.remoteVariants?.[format!.name] : m.remote
      // Déduplication : on ne renvoie pas une image déjà présente sur le site.
      if (known?.url && known.hash === m.sha256 + (appliesFormat ? `:${format!.name}` : '')) {
        urls.set(key, known.url)
        continue
      }
      this.log(`Envoi du média ${m.originalName}`)
      const ext = v.rel.split('.').pop()
      const fileName = appliesFormat ? m.originalName.replace(/\.[^.]+$/, '') + `-${format!.name}.${ext}` : m.originalName
      const ref = await this.connector.uploadMedia({ localId: m.id, path: v.path, fileName, mime: v.mime, alt: m.alt, caption: m.caption, sha256: m.sha256 })
      const stored = { ...ref, hash: m.sha256 + (appliesFormat ? `:${format!.name}` : '') }
      await this.library.setRemote(m.id, appliesFormat ? format!.name : undefined, stored)
      if (appliesFormat) m.remoteVariants = { ...(m.remoteVariants ?? {}), [format!.name]: stored }
      else m.remote = stored
      if (ref.url) urls.set(key, ref.url)
    }
    return urls
  }

  private async syncTaxonomies(content: Content): Promise<{ categoryIds: string[]; tagIds: string[]; terms: { categories: OutgoingTerm[]; tags: OutgoingTerm[] } }> {
    if (content.type === 'page') return { categoryIds: [], tagIds: [], terms: { categories: [], tags: [] } }
    const all = await this.store.listTaxonomies()
    const wanted = [...content.categoryIds, ...(content.type === 'article' ? content.tagIds : [])]
    const result = new Map<string, string>()
    let changed = false
    for (const id of wanted) {
      const t = all.find((x) => x.id === id)
      if (!t) continue
      this.log(`${t.kind === 'category' ? 'Catégorie' : 'Tag'} « ${t.name} »`)
      const ref = await this.connector.upsertTaxonomy(t)
      if (ref.id !== t.remote?.id) {
        t.remote = ref
        changed = true
      }
      result.set(id, ref.id)
    }
    if (changed) await this.store.saveTaxonomies(all as Taxonomy[])
    const term = (id: string): OutgoingTerm | undefined => {
      const t = all.find((x) => x.id === id)
      const rid = result.get(id)
      return t && rid ? { id: rid, name: t.name, slug: t.slug } : undefined
    }
    const categories = content.categoryIds.map(term).filter((x): x is OutgoingTerm => !!x)
    const tags = content.type === 'article' ? content.tagIds.map(term).filter((x): x is OutgoingTerm => !!x) : []
    return { categoryIds: categories.map((t) => t.id), tagIds: tags.map((t) => t.id), terms: { categories, tags } }
  }

  async unpublish(contentId: string): Promise<Content> {
    const c = await this.store.getContent(contentId)
    if (c.remote?.id) await this.connector.unpublish(c.type, c.remote.id)
    return this.store.saveContent({ ...c, status: 'draft', unpublishAt: undefined }, { label: 'Dépublié' })
  }
}

function hasShareBlock(blocks: Block[]): boolean {
  return blocks.some((b) => b.type === 'share' || (!!b.children && hasShareBlock(b.children)))
}

function out_cover(content: Content, urls: Map<string, string>): string | undefined {
  return content.type === 'article' && content.coverMediaId ? urls.get(`${content.coverMediaId}|une`) : undefined
}

/** En sortie « blocs », chaque référence de média est complétée par son URL publique. */
function withRemoteMedia(b: Block, ctx: RenderContext): Block {
  const url = (id: string, f?: string) => ctx.resolveMedia(id, f)?.src
  switch (b.type) {
    case 'image':
      return { ...b, props: { ...b.props, url: url(b.props.mediaId, b.props.format), alt: b.props.alt ?? ctx.resolveMedia(b.props.mediaId)?.alt } } as Block
    case 'file':
      return { ...b, props: { ...b.props, url: url(b.props.mediaId) } } as Block
    case 'gallery':
      return { ...b, props: { ...b.props, images: b.props.mediaIds.map((id) => ({ url: url(id, b.props.format ?? 'galerie'), alt: ctx.resolveMedia(id)?.alt })) } } as Block
    case 'carousel':
      return { ...b, props: { ...b.props, items: b.props.items.map((it) => (it.mediaId ? { ...it, src: url(it.mediaId, b.props.format ?? 'galerie') } : it)) } } as Block
    case 'form': {
      // Définition complète (destinataire compris) pour le site qui affiche et traite le formulaire.
      const f = ctx.resolveForm?.(b.props.formId)
      return { ...b, props: { ...b.props, form: f ? formForSite(f) : undefined } } as Block
    }
    default:
      return b
  }
}
