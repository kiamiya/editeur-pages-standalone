// Partage social (B12) : liens de partage LinkedIn, Facebook, X et e-mail pour les visiteurs.
// Simples liens, sans script ni bouton tiers : aucun cookie n'est déposé tant que le visiteur ne clique pas.
// Aucune publication automatique sur les comptes du client (cahier des charges).

import { escapeAttr, escapeHtml } from './util'

export type ShareNetwork = 'linkedin' | 'facebook' | 'x' | 'email'

export const SHARE_NETWORKS: { id: ShareNetwork; label: string }[] = [
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'x', label: 'X' },
  { id: 'email', label: 'E-mail' }
]

export interface SharePage {
  /** Adresse publique absolue du contenu (http ou https). */
  url?: string
  title: string
}

export interface ShareProps {
  networks: ShareNetwork[]
  /** Texte affiché avant les liens (« Partager » par défaut). */
  label?: string
}

export function isAbsoluteHttpUrl(url: string | undefined): url is string {
  return !!url && /^https?:\/\/[^/\s]+/i.test(url.trim())
}

/** Adresse de partage d'une page pour un réseau. Formats officiels des « intents » de chaque réseau. */
export function shareUrl(network: ShareNetwork, page: { url: string; title: string }): string {
  const u = encodeURIComponent(page.url)
  const t = encodeURIComponent(page.title)
  switch (network) {
    case 'linkedin':
      return `https://www.linkedin.com/sharing/share-offsite/?url=${u}`
    case 'facebook':
      return `https://www.facebook.com/sharer/sharer.php?u=${u}`
    case 'x':
      return `https://x.com/intent/tweet?url=${u}&text=${t}`
    case 'email':
      return `mailto:?subject=${t}&body=${encodeURIComponent(`${page.title}\n${page.url}`)}`
  }
}

const ICON_PATHS: Record<ShareNetwork, string> = {
  linkedin: 'M4 9h4v11H4zM6 3.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM10 9h4v1.6c.6-1 1.9-1.9 3.7-1.9 3.3 0 4.3 2 4.3 5.3V20h-4v-5.3c0-1.5-.3-2.7-1.8-2.7-1.6 0-2.2 1.1-2.2 2.7V20h-4z',
  facebook: 'M14 8V6c0-.9.4-1.5 1.6-1.5H17V1h-2.8C11 1 10 3 10 5.6V8H7.5v3.6H10V23h4V11.6h2.8L17 8z',
  x: 'M3 3h5l4.5 6.2L18 3h3l-7.1 8.2L22 21h-5l-5-6.8L6 21H3l7.6-8.7z',
  email: 'M3 5h18v14H3zm0 0 9 7 9-7'
}

/**
 * Bloc de partage. Si l'adresse publique est connue, les liens sont complets dans le HTML.
 * Sinon (première publication, aperçu), le bloc est masqué et le script des blocs le complète
 * avec l'adresse de la page (lien canonique, og:url ou adresse affichée).
 */
export function renderShare(props: ShareProps, page?: SharePage): string {
  const networks = SHARE_NETWORKS.filter((n) => props.networks.includes(n.id))
  if (networks.length === 0) return ''
  const label = props.label?.trim() || 'Partager'
  const url = isAbsoluteHttpUrl(page?.url) ? page!.url!.trim() : undefined
  const title = page?.title ?? ''
  const items = networks
    .map((n) => {
      const href = url ? ` href="${escapeAttr(shareUrl(n.id, { url, title }))}"` : ''
      const external = n.id === 'email' ? '' : ' target="_blank" rel="noopener noreferrer"'
      const sr = n.id === 'email' ? 'Envoyer par e-mail' : `Partager sur ${n.label}`
      return (
        `<li><a class="ed-share__link ed-share--${n.id}" data-share="${n.id}"${href}${external} aria-label="${escapeAttr(sr)}">` +
        `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="${ICON_PATHS[n.id]}"/></svg>` +
        `<span>${escapeHtml(n.label)}</span></a></li>`
      )
    })
    .join('')
  return (
    `<nav class="ed-share" aria-label="${escapeAttr(label)}"${url ? '' : ' hidden'}${title ? ` data-title="${escapeAttr(title)}"` : ''}>` +
    `<span class="ed-share__label">${escapeHtml(label)}</span><ul>${items}</ul></nav>`
  )
}

export const SHARE_CSS = `
.ed-share{display:flex;flex-wrap:wrap;align-items:center;gap:.75em;margin:1.5em 0}
.ed-share ul{list-style:none;display:flex;flex-wrap:wrap;gap:.5em;margin:0;padding:0}
.ed-share__link{display:inline-flex;align-items:center;gap:.35em;padding:.35em .75em;border:1px solid currentColor;border-radius:4px;text-decoration:none;color:var(--ed-primary,#1d4ed8)}
.ed-share__link svg{fill:currentColor}.ed-share--email svg{fill:none;stroke:currentColor;stroke-width:2}
`

/** Complète les liens de partage dont l'adresse n'était pas connue à la publication. */
export const SHARE_RUNTIME_JS = `
(function(){
var c=document.querySelector('link[rel="canonical"]'),o=document.querySelector('meta[property="og:url"]');
var url=(c&&c.href)||(o&&o.content)||location.href.split('#')[0];
if(!/^https?:/.test(url))return;
var T={linkedin:'https://www.linkedin.com/sharing/share-offsite/?url={u}',facebook:'https://www.facebook.com/sharer/sharer.php?u={u}',x:'https://x.com/intent/tweet?url={u}&text={t}'};
document.querySelectorAll('.ed-share[hidden]').forEach(function(n){
  var title=n.getAttribute('data-title')||document.title,u=encodeURIComponent(url),t=encodeURIComponent(title);
  n.querySelectorAll('[data-share]').forEach(function(a){
    var k=a.getAttribute('data-share');
    a.href=k==='email'?'mailto:?subject='+t+'&body='+encodeURIComponent(title+'\\n'+url):T[k].replace('{u}',u).replace('{t}',t);
  });
  n.hidden=false;
});
})();
`
