// Balise de suivi Google Analytics installée sur le site (demande du 22/12) : code JavaScript de la balise,
// insertion dans les pages, et lecture des balises déjà présentes dans une page.

import { escapeHtml } from './util'

export interface AudienceTag {
  /** ID de mesure « G-… » du flux de données web. */
  measurementId: string
  /**
   * banner : la balise affiche un bandeau et ne charge Google qu'après accord du visiteur ;
   * site : le site a déjà un outil de consentement compatible avec le mode Consentement de Google (refus par défaut).
   */
  consent: 'banner' | 'site'
  /** Page « politique de confidentialité », citée dans le bandeau. */
  privacyUrl?: string
}

export const AUDIENCE_FILE = 'assets/mesure-audience.js'
const MARK = 'data-ed-mesure'

export function normalizeMeasurementId(input: string): string | undefined {
  const v = input.trim().toUpperCase()
  return /^G-[A-Z0-9]{4,20}$/.test(v) ? v : undefined
}

/** Littéral JavaScript sans risque de fermer la balise <script>. */
const js = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

/** Code de la balise. Écrit pour tous les navigateurs, sans dépendance. */
export function audienceTagJs(tag: AudienceTag): string {
  const id = normalizeMeasurementId(tag.measurementId)
  if (!id) throw new Error('ID de mesure incorrect : il commence par « G- ».')
  const privacy = tag.privacyUrl && /^(https?:\/\/|\/)/i.test(tag.privacyUrl) ? tag.privacyUrl : ''
  const base = `(function (w, d) {
  if (w.__edMesure) return;
  w.__edMesure = 1;
  var ID = ${js(id)};
  w.dataLayer = w.dataLayer || [];
  function gtag() { w.dataLayer.push(arguments); }
  if (!w.gtag) w.gtag = gtag;
  function consent(analytics) {
    gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: analytics, wait_for_update: 500 });
  }
  function load() {
    var s = d.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
    d.head.appendChild(s);
    gtag('js', new Date());
    gtag('config', ID);
  }
`
  if (tag.consent === 'site')
    return `${base}  // Refus par défaut ; l'outil de consentement du site envoie ensuite gtag('consent', 'update', …).
  var known = false;
  for (var i = 0; i < w.dataLayer.length; i++) if (w.dataLayer[i] && w.dataLayer[i][0] === 'consent') known = true;
  if (!known) consent('denied');
  load();
})(window, document);
`
  return `${base}  var KEY = 'ed-mesure-audience', SIX_MONTHS = 15552000000, box, small;
  function choice() {
    try {
      var c = JSON.parse(localStorage.getItem(KEY));
      return c && Date.now() - c.at < SIX_MONTHS ? c.ok : null;
    } catch (e) { return null; }
  }
  function forgetCookies() {
    var names = d.cookie.split(';'), parts = location.hostname.split('.');
    for (var i = 0; i < names.length; i++) {
      var n = names[i].split('=')[0].trim();
      if (n.indexOf('_ga') !== 0) continue;
      d.cookie = n + '=; Max-Age=0; path=/';
      for (var j = 0; j < parts.length - 1; j++) d.cookie = n + '=; Max-Age=0; path=/; domain=.' + parts.slice(j).join('.');
    }
  }
  function decide(ok) {
    var before = choice();
    try { localStorage.setItem(KEY, JSON.stringify({ ok: ok, at: Date.now() })); } catch (e) {}
    box.parentNode.removeChild(box);
    box = null;
    if (ok && before !== true) { consent('granted'); load(); }
    if (!ok && before === true) { w['ga-disable-' + ID] = true; forgetCookies(); location.reload(); return; }
    reopen();
  }
  function button(text, fn, css) {
    var b = d.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.style.cssText = css;
    b.onclick = fn;
    return b;
  }
  function open() {
    if (box) return;
    if (small) { small.parentNode.removeChild(small); small = null; }
    box = d.createElement('div');
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Mesure d’audience');
    box.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;max-width:520px;z-index:2147483000;background:#fff;color:#111;border:1px solid #888;border-radius:6px;padding:16px;font:16px/1.5 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25)';
    var p = d.createElement('p');
    p.style.cssText = 'margin:0 0 12px;color:inherit';
    p.textContent = 'Avec votre accord, ce site utilise des cookies Google Analytics pour mesurer sa fréquentation. Vous pouvez changer d’avis à tout moment. ';
    var url = ${js(privacy)};
    if (url) {
      var a = d.createElement('a');
      a.href = url;
      a.textContent = 'En savoir plus';
      a.style.cssText = 'color:#0b57a4;text-decoration:underline';
      p.appendChild(a);
    }
    box.appendChild(p);
    var css = 'font:inherit;font-weight:600;cursor:pointer;background:#fff;color:#111;border:2px solid #111;border-radius:4px;padding:8px 16px;margin:0 8px 0 0';
    box.appendChild(button('Refuser', function () { decide(false); }, css));
    box.appendChild(button('Accepter', function () { decide(true); }, css));
    d.body.appendChild(box);
  }
  // Pour changer d'avis : un lien vers « #cookies » dans la page, sinon un petit bouton.
  function reopen() {
    if (small || d.querySelector('a[href$="#cookies"]')) return;
    small = button('Cookies', open, 'position:fixed;left:8px;bottom:8px;z-index:2147482999;background:#fff;color:#111;border:1px solid #888;border-radius:4px;padding:4px 8px;font:13px system-ui,sans-serif;cursor:pointer');
    d.body.appendChild(small);
  }
  if (choice() === true) { consent('granted'); load(); }
  function ready() {
    d.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href$="#cookies"]');
      if (a) { e.preventDefault(); open(); }
    });
    if (choice() === null) open(); else reopen();
  }
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', ready); else ready();
})(window, document);
`
}

/** Code à coller avant </head> sur un site que l'éditeur ne peut pas modifier lui-même. */
export const audienceSnippet = (tag: AudienceTag): string => `<!-- Mesure d'audience -->\n<script ${MARK}="${normalizeMeasurementId(tag.measurementId) ?? ''}">\n${audienceTagJs(tag)}</script>`

/** Place (ou retire, sans ID) l'appel au fichier de la balise dans une page exportée. Sans effet si rien ne change. */
export function setAudienceScript(html: string, src: string, measurementId: string | undefined): string {
  const clean = html.replace(new RegExp(`<script[^>]*\\b${MARK}\\b[^>]*></script>`, 'g'), '')
  if (!measurementId) return clean
  const script = `<script src="${escapeHtml(src)}" defer ${MARK}="${escapeHtml(measurementId)}"></script>`
  return clean.includes('</head>') ? clean.replace('</head>', () => `${script}</head>`) : script + clean
}

// ---------- Lecture des balises d'une page ----------

export interface FoundTags {
  /** ID de mesure Google Analytics 4. */
  ga4: string[]
  /** Conteneurs Google Tag Manager. */
  gtm: string[]
  /** Anciennes balises Universal Analytics, sans effet depuis leur arrêt par Google. */
  ua: string[]
  /** Autres outils de mesure reconnus. */
  others: string[]
  /** Balise posée par l'éditeur. */
  byEditor: boolean
}

const OTHERS: [string, RegExp][] = [
  ['Matomo', /matomo\.(js|php)|piwik\.(js|php)|_paq\.push/i],
  ['Meta (Facebook) Pixel', /connect\.facebook\.net\/[^"']*fbevents\.js/i],
  ['Google Ads', /["'=]AW-\d{6,}/],
  ['LinkedIn Insight', /snap\.licdn\.com/i],
  ['Microsoft Clarity', /clarity\.ms\/tag/i],
  ['Hotjar', /static\.hotjar\.com/i],
  ['Plausible', /plausible\.io\/js/i],
  ['Piano Analytics (AT Internet)', /tag\.aticdn\.net/i]
]

const all = (text: string, re: RegExp) => [...new Set([...text.matchAll(re)].map((m) => m[1]))]
/** ID « G-… » entre guillemets ou en paramètre d'adresse : évite les faux positifs dans le texte de la page. */
export const ga4Ids = (text: string): string[] => all(text, /(?:["']|[?&]id=)(G-[A-Z0-9]{6,20})(?=["'&\\])/g)

export function findTags(html: string): FoundTags {
  return {
    ga4: ga4Ids(html),
    gtm: all(html, /\b(GTM-[A-Z0-9]{4,12})\b/g),
    ua: all(html, /["'=](UA-\d{4,}-\d+)/g),
    others: OTHERS.filter(([, re]) => re.test(html)).map(([name]) => name),
    byEditor: html.includes(`${MARK}="`)
  }
}
