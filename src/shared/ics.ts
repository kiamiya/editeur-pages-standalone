// Export iCalendar (RFC 5545) des événements de l'agenda public (B08).
import type { EventContent } from './model'
import { stripHtml } from './util'

function icsDate(iso: string, allDay: boolean): string {
  const d = new Date(iso)
  if (allDay) {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}${m}${day}`
  }
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

/** Replie les lignes à 75 octets comme l'exige la norme. */
function fold(line: string): string {
  const out: string[] = []
  let current = ''
  let bytes = 0
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length
    if (bytes + b > 75) {
      out.push(current)
      current = ' ' + ch
      bytes = 1 + b
    } else {
      current += ch
      bytes += b
    }
  }
  out.push(current)
  return out.join('\r\n')
}

export function eventsToIcs(events: EventContent[], opts: { prodId?: string; descriptionOf?: (e: EventContent) => string; urlOf?: (e: EventContent) => string | undefined } = {}): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:${opts.prodId ?? '-//Editeur de pages//FR'}`, 'CALSCALE:GREGORIAN']
  const stamp = icsDate(new Date().toISOString(), false)
  for (const e of events) {
    lines.push('BEGIN:VEVENT')
    lines.push(`UID:${e.id}@editeur-pages`)
    lines.push(`DTSTAMP:${stamp}`)
    if (e.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${icsDate(e.startAt, true)}`)
      // DTEND exclusif pour un événement sur journée entière.
      const end = new Date(e.endAt)
      end.setDate(end.getDate() + 1)
      lines.push(`DTEND;VALUE=DATE:${icsDate(end.toISOString(), true)}`)
    } else {
      lines.push(`DTSTART:${icsDate(e.startAt, false)}`)
      lines.push(`DTEND:${icsDate(e.endAt, false)}`)
    }
    lines.push(`SUMMARY:${escapeText(e.title)}`)
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`)
    const desc = opts.descriptionOf ? stripHtml(opts.descriptionOf(e)) : ''
    if (desc) lines.push(`DESCRIPTION:${escapeText(desc)}`)
    const url = opts.urlOf?.(e) ?? e.remote?.url
    if (url) lines.push(`URL:${url}`)
    if (e.eventType) lines.push(`CATEGORIES:${escapeText(e.eventType)}`)
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
