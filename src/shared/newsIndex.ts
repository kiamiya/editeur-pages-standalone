// Filtres des actualités (B13).
// Sur un CMS (WordPress, REST, headless), l'éditeur envoie catégories, tags et date : le site affiche ses propres filtres.
// Pour l'export statique, il n'y a pas de site pour le faire : l'éditeur génère la page de liste des actualités
// avec des filtres par catégorie et par période, et un index JSON réutilisable.

import { escapeAttr, escapeHtml } from './util'

export interface NewsItem {
  id: string
  title: string
  url: string
  /** Date de publication, ISO. */
  date: string
  excerpt?: string
  imageUrl?: string
  imageAlt?: string
  categories: { name: string; slug: string }[]
  tags: { name: string; slug: string }[]
}

export interface NewsFilters {
  categories: { name: string; slug: string; count: number }[]
  /** Périodes « AAAA-MM », de la plus récente à la plus ancienne. */
  periods: { value: string; label: string; count: number }[]
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

/** Période « AAAA-MM » d'une date, à l'heure de Paris (le site du client est en France). */
export function periodOf(iso: string): string {
  const d = new Date(iso)
  const parts = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit' }).formatToParts(d)
  const y = parts.find((p) => p.type === 'year')!.value
  const m = parts.find((p) => p.type === 'month')!.value
  return `${y}-${m}`
}

export function periodLabel(period: string): string {
  const [y, m] = period.split('-')
  const name = MONTHS[Number(m) - 1] ?? m
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}`
}

/** Actualités de la plus récente à la plus ancienne. */
export function sortNews(items: NewsItem[]): NewsItem[] {
  return [...items].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.title.localeCompare(b.title, 'fr')))
}

/** Valeurs proposées dans les filtres : seulement celles qui ont au moins une actualité. */
export function buildFilters(items: NewsItem[]): NewsFilters {
  const cats = new Map<string, { name: string; slug: string; count: number }>()
  const periods = new Map<string, number>()
  for (const it of items) {
    for (const c of it.categories) {
      const e = cats.get(c.slug) ?? { name: c.name, slug: c.slug, count: 0 }
      e.count++
      cats.set(c.slug, e)
    }
    const p = periodOf(it.date)
    periods.set(p, (periods.get(p) ?? 0) + 1)
  }
  return {
    categories: [...cats.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    periods: [...periods.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([value, count]) => ({ value, label: periodLabel(value), count }))
  }
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric' })
}

/**
 * Corps HTML de la page « Actualités ». Sans script, la liste complète reste lisible ;
 * le script de filtrage affiche le formulaire et lit / écrit les filtres dans l'adresse (?categorie=…&periode=AAAA-MM),
 * pour qu'une vue filtrée puisse être partagée.
 */
export function renderNewsIndex(input: NewsItem[]): string {
  const items = sortNews(input)
  const f = buildFilters(items)
  const opt = (value: string, label: string) => `<option value="${escapeAttr(value)}">${escapeHtml(label)}</option>`
  const form =
    `<form class="ed-news-filters" hidden role="search" aria-label="Filtrer les actualités">` +
    `<label>Catégorie <select name="categorie">${opt('', 'Toutes')}${f.categories.map((c) => opt(c.slug, `${c.name} (${c.count})`)).join('')}</select></label>` +
    `<label>Période <select name="periode">${opt('', 'Toutes')}${f.periods.map((p) => opt(p.value, `${p.label} (${p.count})`)).join('')}</select></label>` +
    `<button type="reset">Tout afficher</button>` +
    `<p class="ed-news-count" aria-live="polite"></p></form>`
  const list = items
    .map((it) => {
      const cats = it.categories.map((c) => c.slug).join(' ')
      const img = it.imageUrl ? `<img src="${escapeAttr(it.imageUrl)}" alt="${escapeAttr(it.imageAlt ?? '')}" loading="lazy">` : ''
      const catLabels = it.categories.length ? `<span class="ed-news-cats">${it.categories.map((c) => escapeHtml(c.name)).join(', ')}</span>` : ''
      return (
        `<li class="ed-news-item" data-categories="${escapeAttr(cats)}" data-period="${periodOf(it.date)}"><article>` +
        img +
        `<h2><a href="${escapeAttr(it.url)}">${escapeHtml(it.title)}</a></h2>` +
        `<p class="ed-news-meta"><time datetime="${escapeAttr(it.date)}">${formatDate(it.date)}</time>${catLabels ? ' · ' + catLabels : ''}</p>` +
        (it.excerpt ? `<p>${escapeHtml(it.excerpt)}</p>` : '') +
        `</article></li>`
      )
    })
    .join('')
  const empty = `<p class="ed-news-empty" hidden>Aucune actualité ne correspond à ces filtres.</p>`
  return items.length ? `${form}<ul class="ed-news">${list}</ul>${empty}` : `<p>Aucune actualité publiée pour le moment.</p>`
}

/** Index JSON des actualités : réutilisable par un autre site ou une page d'accueil. */
export function newsIndexJson(input: NewsItem[]): string {
  const items = sortNews(input)
  return JSON.stringify({ generatedAt: new Date().toISOString(), filters: buildFilters(items), items }, null, 2)
}

export const NEWS_CSS = `
.ed-news-filters{display:flex;flex-wrap:wrap;gap:1em;align-items:end;margin:1.5em 0}
.ed-news-filters label{display:flex;flex-direction:column;font-size:.9em;gap:.25em}
.ed-news-count{flex-basis:100%;margin:0;font-size:.9em;opacity:.8}
.ed-news{list-style:none;padding:0;display:grid;gap:2em}
.ed-news-item img{width:100%;height:auto;display:block;margin-bottom:.5em}
.ed-news-item h2{margin:.25em 0;font-size:1.25em}.ed-news-meta{font-size:.875em;opacity:.8;margin:0}
`

export const NEWS_FILTER_JS = `
(function(){
var f=document.querySelector('.ed-news-filters');if(!f)return;
var items=[].slice.call(document.querySelectorAll('.ed-news-item')),empty=document.querySelector('.ed-news-empty'),count=f.querySelector('.ed-news-count');
var q=new URLSearchParams(location.search);
['categorie','periode'].forEach(function(k){var v=q.get(k);if(v&&f.elements[k].querySelector('option[value="'+CSS.escape(v)+'"]'))f.elements[k].value=v;});
function apply(){
  var c=f.elements.categorie.value,p=f.elements.periode.value,n=0;
  items.forEach(function(li){
    var ok=(!c||(' '+li.getAttribute('data-categories')+' ').indexOf(' '+c+' ')>=0)&&(!p||li.getAttribute('data-period')===p);
    li.hidden=!ok;if(ok)n++;
  });
  empty.hidden=n>0;
  count.textContent=n+(n>1?' actualités':' actualité');
  var u=new URLSearchParams();if(c)u.set('categorie',c);if(p)u.set('periode',p);
  history.replaceState(null,'',location.pathname+(u.toString()?'?'+u:'')+location.hash);
}
f.addEventListener('change',apply);
f.addEventListener('reset',function(){setTimeout(apply,0)});
f.addEventListener('submit',function(e){e.preventDefault()});
f.hidden=false;apply();
})();
`
