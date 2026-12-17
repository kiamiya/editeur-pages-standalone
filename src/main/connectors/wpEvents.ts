// Événements sur WordPress : WordPress n'a pas de type « événement », il vient d'une extension d'agenda.
// Deux branchements, au choix de l'utilisateur dans « Outils connectés » :
//  - « tec » : The Events Calendar, extension d'agenda la plus répandue, avec sa propre API (/wp-json/tribe/events/v1/events) ;
//  - « cpt » : toute autre extension dont le type « événement » est exposé à l'API WordPress (/wp-json/wp/v2/<base>),
//    avec la correspondance des champs (méta) de date, lieu et inscription déclarée par l'utilisateur.
// [Hypothèse] Formats de The Events Calendar repris de sa documentation publique : à vérifier sur un site réel.
import type { EventContent } from '@shared/model'

export type EventMode = 'none' | 'tec' | 'cpt'
export type EventDateFormat = 'local' | 'iso' | 'unix'

export interface WpEventSettings {
  mode?: EventMode
  /** Mode « cpt » : base REST du type, ex. « events ». */
  restBase?: string
  /** Mode « cpt » : nom des champs méta. */
  meta?: Partial<Record<'startAt' | 'endAt' | 'allDay' | 'location' | 'registrationUrl', string>>
  dateFormat?: EventDateFormat
  /** Fuseau des dates « locales » ; par défaut celui du poste. */
  timeZone?: string
}

export interface EventFields {
  startAt: string
  endAt: string
  allDay: boolean
  location?: string
  registrationUrl?: string
}

export function defaultTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris'
}

function parts(d: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]))
  return p as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', string>
}

/** ISO → « AAAA-MM-JJ HH:MM:SS » dans le fuseau donné. */
export function toLocalDateTime(iso: string, timeZone: string): string {
  const p = parts(new Date(iso), timeZone)
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}

/** « AAAA-MM-JJ HH:MM(:SS) » dans le fuseau donné → ISO. */
export function fromLocalDateTime(s: string | undefined, timeZone: string): string | undefined {
  const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return undefined
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0))
  const offset = (t: number) => {
    const p = parts(new Date(t), timeZone)
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t
  }
  let t = asUtc - offset(asUtc)
  t = asUtc - offset(t)
  return new Date(t).toISOString()
}

/** Dates UTC renvoyées par WordPress et The Events Calendar (« 2026-12-17 21:00:00 » ou « 2026-12-17T21:00:00 »). */
export function fromUtcDateTime(s: string | undefined): string | undefined {
  if (!s) return undefined
  const d = new Date(s.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z'))
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

export function formatDate(iso: string, fmt: EventDateFormat, timeZone: string): string | number {
  if (fmt === 'iso') return new Date(iso).toISOString()
  if (fmt === 'unix') return Math.floor(new Date(iso).getTime() / 1000)
  return toLocalDateTime(iso, timeZone)
}

export function parseDate(v: unknown, fmt: EventDateFormat, timeZone: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const raw = Array.isArray(v) ? v[0] : v
  if (fmt === 'unix' || typeof raw === 'number' || /^\d{9,}$/.test(String(raw))) return new Date(Number(raw) * 1000).toISOString()
  if (fmt === 'iso') {
    const d = new Date(String(raw))
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
  }
  return fromLocalDateTime(String(raw), timeZone)
}

/** Corps envoyé à The Events Calendar (création et mise à jour). */
export function tecBody(e: EventContent, html: string, status: string, timeZone: string, publishAt?: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    title: e.title,
    slug: e.slug,
    description: html,
    status,
    start_date: toLocalDateTime(e.startAt, timeZone),
    end_date: toLocalDateTime(e.endAt, timeZone),
    all_day: e.allDay,
    timezone: timeZone,
    website: e.registrationUrl ?? ''
  }
  if (e.location) body.venue = { venue: e.location }
  if (status === 'future' && publishAt) body.date = toLocalDateTime(publishAt, timeZone)
  return body
}

/** Champs méta envoyés pour une extension à type personnalisé. */
export function cptMeta(e: EventContent, s: WpEventSettings, timeZone: string): Record<string, unknown> {
  const m = s.meta ?? {}
  const fmt = s.dateFormat ?? 'local'
  const out: Record<string, unknown> = {}
  if (m.startAt) out[m.startAt] = formatDate(e.startAt, fmt, timeZone)
  if (m.endAt) out[m.endAt] = formatDate(e.endAt, fmt, timeZone)
  if (m.allDay) out[m.allDay] = e.allDay ? 1 : 0
  if (m.location) out[m.location] = e.location ?? ''
  if (m.registrationUrl) out[m.registrationUrl] = e.registrationUrl ?? ''
  return out
}

export function cptEventFields(meta: Record<string, unknown> | undefined, s: WpEventSettings, timeZone: string): Partial<EventFields> {
  if (!meta) return {}
  const m = s.meta ?? {}
  const fmt = s.dateFormat ?? 'local'
  const str = (k?: string) => {
    const v = k ? meta[k] : undefined
    const x = Array.isArray(v) ? v[0] : v
    return x === undefined || x === null || x === '' ? undefined : String(x)
  }
  return {
    startAt: m.startAt ? parseDate(meta[m.startAt], fmt, timeZone) : undefined,
    endAt: m.endAt ? parseDate(meta[m.endAt], fmt, timeZone) : undefined,
    allDay: m.allDay ? ['1', 'true', 'yes', 'on'].includes(String(str(m.allDay)).toLowerCase()) : undefined,
    location: str(m.location),
    registrationUrl: str(m.registrationUrl)
  }
}

export interface TecEvent {
  id: number
  url: string
  slug: string
  status: string
  title: string
  description: string
  excerpt?: string
  date_utc?: string
  modified_utc?: string
  utc_start_date?: string
  utc_end_date?: string
  start_date?: string
  end_date?: string
  all_day?: boolean
  website?: string
  venue?: { venue?: string } | unknown[]
}

export function tecEventFields(t: TecEvent): EventFields {
  const venue = t.venue && !Array.isArray(t.venue) ? t.venue.venue : undefined
  return {
    startAt: fromUtcDateTime(t.utc_start_date) ?? new Date().toISOString(),
    endAt: fromUtcDateTime(t.utc_end_date) ?? fromUtcDateTime(t.utc_start_date) ?? new Date().toISOString(),
    allDay: !!t.all_day,
    location: venue || undefined,
    registrationUrl: t.website || undefined
  }
}
