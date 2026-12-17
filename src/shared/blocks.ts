// Catalogue de blocs : rendu HTML sémantique et contrôles avant publication.
// Le HTML produit ici est la « spécification HTML de chaque bloc » promise dans l'architecture :
// un site qui reçoit des blocs JSON doit les afficher avec ce même HTML pour garder un rendu fidèle.

import type { Block, BlockType, CarouselItem, Content } from './model'
import { escapeAttr, escapeHtml, formatBytes, newId, safeUrl } from './util'
import { FORMS_CSS, FORMS_RUNTIME_JS, renderForm, validateForm, type FormDefinition } from './forms'
import { renderShare, SHARE_CSS, SHARE_RUNTIME_JS, type SharePage } from './share'

export interface ResolvedMedia {
  src: string
  alt: string
  width?: number
  height?: number
  name: string
  size: number
  mime: string
  caption?: string
  credit?: string
}

export interface RenderContext {
  resolveMedia(mediaId: string, format?: string): ResolvedMedia | undefined
  /** Formulaires du projet (B07). Absent : les blocs « Formulaire » ne sont pas rendus. */
  resolveForm?(formId: string): FormDefinition | undefined
  /** Page en cours de rendu : sert aux liens de partage (B12). */
  page?: SharePage
}

export interface BlockDefinition {
  type: BlockType
  label: string
  /** Besoins client couverts. */
  needs: string[]
  create(): Block
}

export const BLOCK_DEFINITIONS: BlockDefinition[] = [
  { type: 'richtext', label: 'Texte riche', needs: ['B09', 'B15'], create: () => ({ id: newId('b'), type: 'richtext', props: { html: '<p></p>' } }) },
  { type: 'heading', label: 'Intertitre', needs: ['B09'], create: () => ({ id: newId('b'), type: 'heading', props: { level: 2, text: '' } }) },
  { type: 'image', label: 'Image', needs: ['B03', 'B09'], create: () => ({ id: newId('b'), type: 'image', props: { mediaId: '', align: 'none' } }) },
  { type: 'gallery', label: 'Galerie photo', needs: ['B03', 'B15'], create: () => ({ id: newId('b'), type: 'gallery', props: { mediaIds: [], columns: 3 } }) },
  { type: 'carousel', label: 'Carrousel photo / vidéo', needs: ['B02', 'B03', 'B15'], create: () => ({ id: newId('b'), type: 'carousel', props: { items: [], autoplay: false, interval: 5 } }) },
  { type: 'embed', label: 'Vidéo YouTube / Vimeo', needs: ['B02', 'B15'], create: () => ({ id: newId('b'), type: 'embed', props: { url: '' } }) },
  { type: 'icon', label: 'Icône', needs: ['B15'], create: () => ({ id: newId('b'), type: 'icon', props: { icon: 'info', text: '' } }) },
  { type: 'quote', label: 'Citation', needs: ['B15'], create: () => ({ id: newId('b'), type: 'quote', props: { text: '' } }) },
  { type: 'cta', label: 'Bouton', needs: ['B09'], create: () => ({ id: newId('b'), type: 'cta', props: { label: 'En savoir plus', href: '', style: 'primary' } }) },
  {
    type: 'columns',
    label: 'Colonnes',
    needs: ['B09'],
    create: () => ({
      id: newId('b'),
      type: 'columns',
      props: { count: 2 },
      children: [
        { id: newId('b'), type: 'section', props: {}, children: [] },
        { id: newId('b'), type: 'section', props: {}, children: [] }
      ]
    })
  },
  { type: 'file', label: 'Document téléchargeable', needs: ['B04'], create: () => ({ id: newId('b'), type: 'file', props: { mediaId: '' } }) },
  { type: 'form', label: 'Formulaire', needs: ['B07'], create: () => ({ id: newId('b'), type: 'form', props: { formId: '' } }) },
  { type: 'share', label: 'Partage (réseaux sociaux, e-mail)', needs: ['B12'], create: () => ({ id: newId('b'), type: 'share', props: { networks: ['linkedin', 'facebook', 'x', 'email'] } }) }
]

/** Bibliothèque d'icônes intégrée (SVG 24×24, trait). Extensible. */
export const ICONS: Record<string, { label: string; path: string }> = {
  info: { label: 'Information', path: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 9v6m0-10v.01' },
  calendar: { label: 'Calendrier', path: 'M3 5h18v16H3zM3 9h18M8 3v4m8-4v4' },
  mail: { label: 'E-mail', path: 'M3 5h18v14H3zm0 0 9 7 9-7' },
  phone: { label: 'Téléphone', path: 'M5 3h4l2 5-3 2a11 11 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2z' },
  location: { label: 'Lieu', path: 'M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12zm0-9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z' },
  check: { label: 'Validé', path: 'M4 12l5 5L20 6' },
  download: { label: 'Téléchargement', path: 'M12 3v12m0 0-5-5m5 5 5-5M4 21h16' },
  user: { label: 'Personne', path: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0' },
  star: { label: 'Étoile', path: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z' },
  link: { label: 'Lien', path: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1m2 5a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1' }
}

// ---------- Vidéos ----------

export interface VideoInfo {
  provider: 'youtube' | 'vimeo'
  id: string
  embedUrl: string
  thumbnail?: string
}

export function parseVideoUrl(url: string): VideoInfo | undefined {
  const u = url.trim()
  let m = u.match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/)
  if (m) {
    return {
      provider: 'youtube',
      id: m[1],
      // youtube-nocookie : aucun cookie déposé tant que la lecture n'a pas commencé.
      embedUrl: `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1`,
      thumbnail: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`
    }
  }
  m = u.match(/^(?:https?:\/\/)?(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d+)/)
  if (m) {
    return { provider: 'vimeo', id: m[1], embedUrl: `https://player.vimeo.com/video/${m[1]}?autoplay=1&dnt=1` }
  }
  return undefined
}

/**
 * Vidéo chargée au clic : seul un lien et une vignette sont dans la page.
 * Le script d'exécution (RUNTIME_JS) remplace le lien par l'iframe au clic.
 * Sans script, le lien ouvre la vidéo sur la plateforme : le contenu reste accessible.
 */
function renderVideo(url: string, title: string | undefined, caption?: string): string {
  const v = parseVideoUrl(url)
  if (!v) return ''
  const label = title || (v.provider === 'youtube' ? 'Vidéo YouTube' : 'Vidéo Vimeo')
  const thumb = v.thumbnail ? `<img src="${escapeAttr(v.thumbnail)}" alt="" loading="lazy">` : ''
  return (
    `<figure class="ed-video" data-provider="${v.provider}">` +
    `<a class="ed-video__poster" href="${escapeAttr(url)}" data-embed="${escapeAttr(v.embedUrl)}" aria-label="Lire : ${escapeAttr(label)}">` +
    `${thumb}<span class="ed-video__play" aria-hidden="true"></span>` +
    `<span class="ed-video__notice">La vidéo sera chargée depuis ${v.provider === 'youtube' ? 'YouTube' : 'Vimeo'} au clic.</span></a>` +
    (caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '') +
    `</figure>`
  )
}

// ---------- Rendu ----------

function imgTag(m: ResolvedMedia, altOverride?: string, extraClass = ''): string {
  const alt = altOverride ?? m.alt
  const dims = m.width && m.height ? ` width="${m.width}" height="${m.height}"` : ''
  const cls = extraClass ? ` class="${extraClass}"` : ''
  return `<img src="${escapeAttr(m.src)}" alt="${escapeAttr(alt)}"${dims}${cls} loading="lazy">`
}

function renderCarouselItem(item: CarouselItem, ctx: RenderContext, format?: string): string {
  if (item.kind === 'video' && item.url) return `<li class="ed-carousel__slide">${renderVideo(item.url, undefined, item.caption)}</li>`
  if (item.kind === 'image' && item.mediaId) {
    const m = ctx.resolveMedia(item.mediaId, format)
    if (!m) return ''
    const cap = item.caption ? `<figcaption>${escapeHtml(item.caption)}</figcaption>` : ''
    return `<li class="ed-carousel__slide"><figure>${imgTag(m)}${cap}</figure></li>`
  }
  return ''
}

export function renderBlock(block: Block, ctx: RenderContext): string {
  switch (block.type) {
    case 'richtext':
      return `<div class="ed-text">${block.props.html}</div>`
    case 'heading': {
      const l = block.props.level
      return `<h${l}>${escapeHtml(block.props.text)}</h${l}>`
    }
    case 'image': {
      const m = ctx.resolveMedia(block.props.mediaId, block.props.format)
      if (!m) return ''
      const align = block.props.align ?? 'none'
      let img = imgTag(m, block.props.alt)
      if (block.props.link) img = `<a href="${escapeAttr(safeUrl(block.props.link))}">${img}</a>`
      const cap = block.props.caption ?? m.caption
      const credit = m.credit ? ` <small class="ed-credit">© ${escapeHtml(m.credit)}</small>` : ''
      return `<figure class="ed-image ed-align-${align}">${img}${cap || credit ? `<figcaption>${escapeHtml(cap ?? '')}${credit}</figcaption>` : ''}</figure>`
    }
    case 'gallery': {
      const items = block.props.mediaIds
        .map((id) => ctx.resolveMedia(id, block.props.format ?? 'galerie'))
        .filter((m): m is ResolvedMedia => !!m)
        .map((m) => {
          const full = m.src
          return `<li><a href="${escapeAttr(full)}" data-lightbox>${imgTag(m)}</a></li>`
        })
      return `<ul class="ed-gallery ed-cols-${block.props.columns}">${items.join('')}</ul>`
    }
    case 'carousel': {
      const slides = block.props.items.map((it) => renderCarouselItem(it, ctx, block.props.format ?? 'galerie')).join('')
      const auto = block.props.autoplay ? ` data-autoplay="${(block.props.interval ?? 5) * 1000}"` : ''
      return (
        `<div class="ed-carousel" role="region" aria-roledescription="carrousel" aria-label="Carrousel"${auto}>` +
        `<ul class="ed-carousel__track">${slides}</ul>` +
        `<button type="button" class="ed-carousel__prev" aria-label="Précédent">‹</button>` +
        `<button type="button" class="ed-carousel__next" aria-label="Suivant">›</button></div>`
      )
    }
    case 'embed':
      return renderVideo(block.props.url, block.props.title, block.props.caption)
    case 'icon': {
      const icon = ICONS[block.props.icon] ?? ICONS.info
      return (
        `<p class="ed-icon"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icon.path}"/></svg>` +
        (block.props.text ? `<span>${escapeHtml(block.props.text)}</span>` : '') +
        `</p>`
      )
    }
    case 'file': {
      const m = ctx.resolveMedia(block.props.mediaId)
      if (!m) return ''
      const ext = m.name.split('.').pop()?.toUpperCase() ?? ''
      const label = block.props.label || m.name
      return `<p class="ed-file"><a href="${escapeAttr(m.src)}" download>${escapeHtml(label)}</a> <span class="ed-file__meta">(${escapeHtml(ext)}, ${formatBytes(m.size)})</span></p>`
    }
    case 'quote': {
      const who = [block.props.author, block.props.role].filter(Boolean).map((s) => escapeHtml(s!)).join(', ')
      return `<figure class="ed-quote"><blockquote><p>${escapeHtml(block.props.text)}</p></blockquote>${who ? `<figcaption>${who}</figcaption>` : ''}</figure>`
    }
    case 'cta':
      // Bouton facultatif (zones de la page d'accueil) : sans libellé, rien n'est affiché.
      if (!block.props.label.trim()) return ''
      return `<p class="ed-cta"><a class="ed-btn ed-btn--${block.props.style}" href="${escapeAttr(safeUrl(block.props.href))}">${escapeHtml(block.props.label)}</a></p>`
    case 'columns':
      return `<div class="ed-columns ed-cols-${block.props.count}">${(block.children ?? []).map((c) => renderBlock(c, ctx)).join('')}</div>`
    case 'section': {
      const bg = block.props.background ? ` style="background:${escapeAttr(block.props.background)}"` : ''
      if (block.props.zone)
        return `<section class="ed-section ed-home-${escapeAttr(block.props.zone)}" data-zone="${escapeAttr(block.props.zone)}"${bg}>${renderBlocks(block.children ?? [], ctx)}</section>`
      return `<div class="ed-section"${bg}>${renderBlocks(block.children ?? [], ctx)}</div>`
    }
    case 'form': {
      const f = ctx.resolveForm?.(block.props.formId)
      return f ? renderForm(f) : ''
    }
    case 'share':
      return renderShare(block.props, ctx.page)
  }
}

export function renderBlocks(blocks: Block[], ctx: RenderContext): string {
  return blocks.map((b) => renderBlock(b, ctx)).join('\n')
}

/** Médias référencés par une liste de blocs (pour l'envoi préalable des médias). */
export function collectMediaIds(blocks: Block[]): Set<string> {
  const ids = new Set<string>()
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.type === 'image' || b.type === 'file') b.props.mediaId && ids.add(b.props.mediaId)
      if (b.type === 'gallery') b.props.mediaIds.forEach((id) => ids.add(id))
      if (b.type === 'carousel') b.props.items.forEach((it) => it.mediaId && ids.add(it.mediaId))
      if (b.children) walk(b.children)
    }
  }
  walk(blocks)
  return ids
}

export function mapBlocks(blocks: Block[], fn: (b: Block) => Block): Block[] {
  return blocks.map((b) => {
    const nb = fn(b)
    return nb.children ? { ...nb, children: mapBlocks(nb.children, fn) } : nb
  })
}

// ---------- Contrôles avant publication ----------

export interface Issue {
  level: 'error' | 'warning'
  message: string
  blockId?: string
}

export function validateContent(content: Content, ctx: RenderContext): Issue[] {
  const issues: Issue[] = []
  if (!content.title.trim()) issues.push({ level: 'error', message: 'Le titre est obligatoire.' })
  if (!content.slug.trim()) issues.push({ level: 'error', message: "L'adresse (slug) est obligatoire." })
  if (content.type === 'article' && content.categoryIds.length === 0)
    issues.push({ level: 'warning', message: 'Aucune catégorie : choisissez une catégorie principale.' })
  if (content.type === 'event' && content.endAt < content.startAt)
    issues.push({ level: 'error', message: "La fin de l'événement est avant son début." })
  if (content.type === 'page' && content.parentId === content.id)
    issues.push({ level: 'error', message: 'Une page ne peut pas être sa propre page parente.' })
  if (content.status === 'scheduled' && !content.publishAt)
    issues.push({ level: 'error', message: 'Choisissez une date de publication programmée.' })

  let lastLevel = 1
  const checkAlt = (mediaId: string, blockId: string, override?: string) => {
    if (!mediaId) {
      issues.push({ level: 'error', message: 'Image non choisie.', blockId })
      return
    }
    const m = ctx.resolveMedia(mediaId)
    if (!m) issues.push({ level: 'error', message: 'Image introuvable dans la médiathèque.', blockId })
    else if (!(override ?? m.alt).trim())
      issues.push({ level: 'error', message: `Texte alternatif manquant pour « ${m.name} » (obligatoire pour l'accessibilité).`, blockId })
  }
  const walk = (list: Block[]) => {
    for (const b of list) {
      switch (b.type) {
        case 'heading':
          if (b.props.level > lastLevel + 1)
            issues.push({ level: 'warning', message: `Intertitre de niveau ${b.props.level} après un niveau ${lastLevel} : un niveau est sauté.`, blockId: b.id })
          lastLevel = b.props.level
          if (!b.props.text.trim()) issues.push({ level: 'warning', message: 'Intertitre vide.', blockId: b.id })
          break
        case 'image':
          checkAlt(b.props.mediaId, b.id, b.props.alt)
          break
        case 'gallery':
          if (b.props.mediaIds.length === 0) issues.push({ level: 'warning', message: 'Galerie vide.', blockId: b.id })
          b.props.mediaIds.forEach((id) => checkAlt(id, b.id))
          break
        case 'carousel':
          if (b.props.items.length === 0) issues.push({ level: 'warning', message: 'Carrousel vide : ajoutez une photo ou une vidéo.', blockId: b.id })
          b.props.items.forEach((it) => {
            if (it.kind === 'image' && it.mediaId) checkAlt(it.mediaId, b.id)
            if (it.kind === 'video' && !parseVideoUrl(it.url ?? ''))
              issues.push({ level: 'error', message: 'Vidéo du carrousel : seules YouTube et Vimeo sont acceptées.', blockId: b.id })
          })
          break
        case 'embed':
          if (!parseVideoUrl(b.props.url))
            issues.push({ level: 'error', message: 'Adresse de vidéo non reconnue : seules YouTube et Vimeo sont acceptées.', blockId: b.id })
          break
        case 'file':
          if (!b.props.mediaId || !ctx.resolveMedia(b.props.mediaId))
            issues.push({ level: 'error', message: 'Document non choisi.', blockId: b.id })
          break
        case 'cta':
          if (b.props.label.trim() && !b.props.href.trim()) issues.push({ level: 'error', message: 'Bouton sans lien.', blockId: b.id })
          break
        case 'form': {
          if (!b.props.formId) {
            issues.push({ level: 'error', message: 'Formulaire non choisi.', blockId: b.id })
            break
          }
          if (!ctx.resolveForm) break
          const f = ctx.resolveForm(b.props.formId)
          if (!f) issues.push({ level: 'error', message: 'Formulaire introuvable : il a peut-être été supprimé.', blockId: b.id })
          else {
            const errs = validateForm(f).filter((i) => i.level === 'error')
            if (errs.length) issues.push({ level: 'error', message: `Formulaire « ${f.name} » incomplet : ${errs.map((i) => i.message).join(' ')}`, blockId: b.id })
          }
          break
        }
        case 'share':
          if (b.props.networks.length === 0) issues.push({ level: 'warning', message: 'Partage : aucun réseau choisi, le bloc ne sera pas affiché.', blockId: b.id })
          break
      }
      if (b.children) walk(b.children)
    }
  }
  walk(content.blocks)
  return issues
}

// ---------- Styles et script d'exécution des blocs ----------

/** Feuille de style minimale des blocs, ajoutée à l'aperçu et à l'export statique. */
export const BLOCKS_CSS = `
.ed-image{margin:1.5em 0}.ed-image img{max-width:100%;height:auto}
.ed-align-left{float:left;margin:0 1.5em 1em 0;max-width:50%}.ed-align-right{float:right;margin:0 0 1em 1.5em;max-width:50%}
.ed-align-center{text-align:center}.ed-align-full img{width:100%}
.ed-image figcaption,.ed-video figcaption{font-size:.875em;opacity:.8}
.ed-gallery{list-style:none;padding:0;display:grid;gap:.5em}.ed-gallery img{width:100%;height:auto;display:block}
.ed-cols-2{grid-template-columns:repeat(2,1fr)}.ed-cols-3{grid-template-columns:repeat(3,1fr)}.ed-cols-4{grid-template-columns:repeat(4,1fr)}
.ed-columns{display:grid;gap:1.5em}
@media (max-width:640px){.ed-columns,.ed-gallery{grid-template-columns:1fr 1fr}.ed-columns{grid-template-columns:1fr}.ed-align-left,.ed-align-right{float:none;max-width:100%;margin:1em 0}}
.ed-carousel{position:relative;overflow:hidden}.ed-carousel__track{list-style:none;margin:0;padding:0;display:flex;transition:transform .4s}
.ed-carousel__slide{flex:0 0 100%}.ed-carousel__slide img{width:100%;height:auto;display:block}
.ed-carousel__prev,.ed-carousel__next{position:absolute;top:50%;transform:translateY(-50%);border:0;background:rgba(0,0,0,.5);color:#fff;font-size:2em;width:1.5em;height:1.5em;cursor:pointer}
.ed-carousel__prev{left:.25em}.ed-carousel__next{right:.25em}
.ed-video__poster{position:relative;display:block;aspect-ratio:16/9;background:#000;color:#fff;text-decoration:none}
.ed-video__poster img{width:100%;height:100%;object-fit:cover;opacity:.8}
.ed-video__play{position:absolute;left:50%;top:50%;width:68px;height:48px;margin:-24px 0 0 -34px;background:#e00;border-radius:12px}
.ed-video__play::after{content:"";position:absolute;left:27px;top:14px;border-style:solid;border-width:10px 0 10px 18px;border-color:transparent transparent transparent #fff}
.ed-video__notice{position:absolute;left:0;right:0;bottom:0;padding:.4em .8em;font-size:.8em;background:rgba(0,0,0,.6)}
.ed-video iframe{width:100%;aspect-ratio:16/9;border:0}
.ed-icon{display:flex;align-items:center;gap:.5em}
.ed-quote blockquote{margin:0;padding-left:1em;border-left:4px solid currentColor;font-size:1.15em}
.ed-btn{display:inline-block;padding:.6em 1.2em;border-radius:4px;text-decoration:none}
.ed-btn--primary{background:var(--ed-primary,#1d4ed8);color:#fff}.ed-btn--secondary{border:2px solid var(--ed-primary,#1d4ed8);color:var(--ed-primary,#1d4ed8)}
.ed-file__meta{opacity:.7;font-size:.875em}
` + FORMS_CSS + SHARE_CSS

/** Script d'exécution : vidéos chargées au clic et carrousels. Aucune dépendance, aucun cookie. */
export const RUNTIME_JS = `
(function(){
document.addEventListener('click',function(e){
  var a=e.target.closest&&e.target.closest('.ed-video__poster');
  if(!a)return; e.preventDefault();
  var f=document.createElement('iframe');
  f.src=a.getAttribute('data-embed'); f.allow='autoplay; fullscreen; picture-in-picture'; f.allowFullscreen=true;
  f.title=a.getAttribute('aria-label')||'Vidéo'; a.replaceWith(f);
});
document.querySelectorAll('.ed-carousel').forEach(function(c){
  var t=c.querySelector('.ed-carousel__track'),n=t.children.length,i=0;
  function go(k){i=(k+n)%n;t.style.transform='translateX('+(-100*i)+'%)';}
  c.querySelector('.ed-carousel__prev').onclick=function(){go(i-1)};
  c.querySelector('.ed-carousel__next').onclick=function(){go(i+1)};
  var d=+c.getAttribute('data-autoplay'); if(d&&n>1){var h=setInterval(function(){go(i+1)},d);c.addEventListener('mouseenter',function(){clearInterval(h)});}
});
${FORMS_RUNTIME_JS}
})();
` + SHARE_RUNTIME_JS
