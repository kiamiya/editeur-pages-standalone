// Statistiques Google Analytics 4 : réglages du projet, rapport affiché et petites règles partagées.
// La clé d'accès n'est jamais ici : elle reste dans le coffre du poste (voir analyticsSecretKey).

import type { AudienceTag } from './audienceTag'
import type { Content } from './model'

/** Réglages rangés dans projet.json : partageables, sans secret. */
export interface AnalyticsConfig {
  id: string
  /** ID de la propriété GA4 (nombre), pour lire les statistiques. Vide si seule la balise est utilisée. */
  propertyId: string
  /** Balise de suivi posée sur le site par l'éditeur. */
  tag?: AudienceTag
}

export const ANALYTICS_PERIODS = [7, 28, 90] as const
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number]

export interface AnalyticsTotals {
  users: number
  sessions: number
  views: number
  /** Durée moyenne d'une session, en secondes. */
  avgDuration: number
}

export interface AnalyticsReport {
  days: AnalyticsPeriod
  /** Premier et dernier jour couverts (AAAA-MM-JJ, fuseau de la propriété). Le jour en cours est exclu : ses chiffres sont partiels. */
  from: string
  to: string
  totals: AnalyticsTotals
  previous: AnalyticsTotals
  daily: { date: string; users: number; views: number }[]
  pages: { path: string; views: number; users: number }[]
  channels: { name: string; sessions: number }[]
  devices: { name: string; sessions: number }[]
  /** Google masque les petits volumes pour protéger l'anonymat des visiteurs. */
  thresholded: boolean
}

/** Clé du compte de service dans le coffre du poste. */
export const analyticsSecretKey = (id: string): string => `analytics:${id}`

/** Accepte « 123456789 » ou « properties/123456789 » ; renvoie undefined sinon. */
export function normalizePropertyId(input: string): string | undefined {
  return /^(?:properties\/)?(\d+)$/.exec(input.trim())?.[1]
}

/** Message d'aide si la saisie n'est pas un ID de propriété. */
export function propertyIdIssue(input: string): string | undefined {
  const v = input.trim()
  if (!v || normalizePropertyId(v)) return undefined
  if (/^G-/i.test(v)) return '« G-… » est l’ID de mesure de la balise. Il faut l’ID de la propriété, un nombre : Google Analytics › Administration › Détails de la propriété.'
  if (/^UA-/i.test(v)) return '« UA-… » désigne une ancienne propriété Universal Analytics, arrêtée par Google. Il faut l’ID d’une propriété GA4, un nombre.'
  return 'L’ID de propriété est un nombre, par exemple 123456789.'
}

/** Jours AAAA-MM-JJ de la période : `days` jours complets, jusqu'à hier dans le fuseau de la propriété. */
export function periodDays(days: number, timeZone: string, now = new Date()): string[] {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const base = Date.parse(`${today}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) => new Date(base - (days - i) * 86_400_000).toISOString().slice(0, 10))
}

/** Évolution en pourcentage, ou null sans point de comparaison. */
export function evolution(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null
}

function normalizePath(path: string): string {
  let p = path
  try {
    p = decodeURI(path)
  } catch {
    /* encodage invalide : comparé tel quel */
  }
  return p.replace(/\/index\.html?$/i, '/').replace(/\/+$/, '') || '/'
}

/** Contenus publiés de l'éditeur, retrouvés par le chemin de leur adresse sur le site. */
export function contentsByPath(contents: Content[]): (path: string) => Content | undefined {
  const map = new Map<string, Content>()
  for (const c of contents) {
    if (!c.remote?.url) continue
    try {
      map.set(normalizePath(new URL(c.remote.url).pathname), c)
    } catch {
      /* adresse incomplète */
    }
  }
  return (path) => map.get(normalizePath(path))
}

const CHANNELS: Record<string, string> = {
  Direct: 'Accès direct',
  'Organic Search': 'Moteurs de recherche',
  'Paid Search': 'Annonces dans les moteurs de recherche',
  'Organic Social': 'Réseaux sociaux',
  'Paid Social': 'Annonces sur les réseaux sociaux',
  'Organic Video': 'Vidéos',
  'Paid Video': 'Annonces vidéo',
  'Organic Shopping': 'Sites marchands',
  'Paid Shopping': 'Annonces sur des sites marchands',
  'Paid Other': 'Autres annonces',
  'Cross-network': 'Annonces multi-réseaux',
  Display: 'Bannières',
  Email: 'E-mail',
  Referral: 'Liens depuis d’autres sites',
  Affiliates: 'Affiliation',
  Audio: 'Audio',
  SMS: 'SMS',
  'Mobile Push Notifications': 'Notifications mobiles',
  'AI Assistant': 'Assistants IA',
  Unassigned: 'Non attribué'
}
const DEVICES: Record<string, string> = { desktop: 'Ordinateur', mobile: 'Mobile', tablet: 'Tablette', 'smart tv': 'Télévision' }

export const channelLabel = (name: string): string => CHANNELS[name] ?? name
export const deviceLabel = (name: string): string => DEVICES[name.toLowerCase()] ?? name
