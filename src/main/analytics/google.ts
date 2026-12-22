// Lecture des statistiques par l'API Google Analytics Data (v1beta), avec un compte de service.
// Accès en lecture seule (portée analytics.readonly) ; la clé vient du coffre du poste.

import { createPrivateKey, createSign } from 'node:crypto'
import { periodDays, type AnalyticsPeriod, type AnalyticsReport, type AnalyticsTotals } from '@shared/analytics'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API = 'https://analyticsdata.googleapis.com/v1beta'
const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly'
const TIMEOUT_MS = 30_000
const PAGES_LIMIT = 200

export interface ServiceAccountKey {
  client_email: string
  private_key: string
  private_key_id?: string
}

/** Vérifie le fichier .json téléchargé depuis Google Cloud et n'en garde que le nécessaire. */
export function parseServiceAccount(json: string): ServiceAccountKey {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(json)
  } catch {
    throw new Error('Ce fichier n’est pas un fichier .json valide.')
  }
  if (data?.type !== 'service_account' || typeof data.client_email !== 'string' || typeof data.private_key !== 'string')
    throw new Error('Ce fichier n’est pas une clé de compte de service Google. Dans Google Cloud : Comptes de service › Clés › Ajouter une clé › JSON.')
  try {
    createPrivateKey(data.private_key)
  } catch {
    throw new Error('La clé privée de ce fichier est illisible : téléchargez une nouvelle clé depuis Google Cloud.')
  }
  return { client_email: data.client_email, private_key: data.private_key, private_key_id: typeof data.private_key_id === 'string' ? data.private_key_id : undefined }
}

interface Row {
  dimensionValues?: { value?: string }[]
  metricValues?: { value?: string }[]
}
interface GaReport {
  dimensionHeaders?: { name: string }[]
  rows?: Row[]
  metadata?: { timeZone?: string; subjectToThresholding?: boolean }
}
interface GaError {
  error?: { status?: string; message?: string; details?: { reason?: string }[] }
}

const dim = (r: Row, i = 0) => r.dimensionValues?.[i]?.value ?? ''
const num = (r: Row | undefined, i: number) => Number(r?.metricValues?.[i]?.value ?? 0) || 0
const metrics = (...names: string[]) => names.map((name) => ({ name }))

export class GoogleAnalytics {
  private token: { value: string; expiresAt: number } | null = null

  constructor(
    private key: ServiceAccountKey,
    private propertyId: string,
    private fetchFn: typeof fetch,
    private now: () => Date = () => new Date()
  ) {}

  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch {
      throw new Error('Google Analytics est injoignable : vérifiez la connexion internet de ce poste.')
    }
  }

  private async accessToken(): Promise<string> {
    const now = Math.floor(this.now().getTime() / 1000)
    if (this.token && this.token.expiresAt > now + 60) return this.token.value
    const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const unsigned = `${part({ alg: 'RS256', typ: 'JWT', kid: this.key.private_key_id })}.${part({ iss: this.key.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`
    const signature = createSign('RSA-SHA256').update(unsigned).sign(this.key.private_key, 'base64url')
    const r = await this.send(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }).toString()
    })
    const data = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string }
    if (!r.ok || !data.access_token) {
      if (data.error === 'invalid_grant' && /short-lived|iat|exp/i.test(data.error_description ?? ''))
        throw new Error('Google refuse la connexion : l’heure de ce poste est décalée. Synchronisez l’horloge de Windows, puis réessayez.')
      if (data.error === 'invalid_grant') throw new Error('Google refuse la clé d’accès : elle a été supprimée, désactivée ou a expiré. Importez une nouvelle clé.')
      throw new Error(`Connexion à Google impossible (${data.error_description ?? data.error ?? `erreur ${r.status}`}).`)
    }
    this.token = { value: data.access_token, expiresAt: now + (data.expires_in ?? 3600) }
    return data.access_token
  }

  private explain(status: number, body: GaError): Error {
    const e = body.error
    if (e?.details?.some((d) => d.reason === 'SERVICE_DISABLED'))
      return new Error('L’API « Google Analytics Data API » n’est pas activée dans le projet Google Cloud de cette clé. Activez-la, attendez quelques minutes, puis réessayez.')
    if (status === 403)
      return new Error(`Accès refusé à la propriété ${this.propertyId}. Dans Google Analytics › Administration › Gestion des accès à la propriété, ajoutez ${this.key.client_email} avec le rôle « Lecteur », et vérifiez l’ID de propriété.`)
    if (status === 429) return new Error('Le quota de lecture de Google Analytics est atteint : réessayez plus tard.')
    if (status >= 500) return new Error('Google Analytics ne répond pas correctement pour l’instant : réessayez dans quelques minutes.')
    return new Error(`Google Analytics a refusé la demande (${e?.message ?? `erreur ${status}`}).`)
  }

  private async call<T>(method: string, body: unknown): Promise<T> {
    const r = await this.send(`${API}/properties/${this.propertyId}:${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    const data = await r.json().catch(() => ({}))
    if (!r.ok) throw this.explain(r.status, data as GaError)
    return data as T
  }

  /** Vérifie la clé et le droit de lecture sur la propriété ; renvoie les vues des 7 derniers jours. */
  async test(): Promise<number> {
    const r = await this.call<GaReport>('runReport', { dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }], metrics: metrics('screenPageViews') })
    return num(r.rows?.[0], 0)
  }

  async report(days: AnalyticsPeriod): Promise<AnalyticsReport> {
    const current = { startDate: `${days}daysAgo`, endDate: 'yesterday', name: 'actuelle' }
    const previous = { startDate: `${days * 2}daysAgo`, endDate: `${days + 1}daysAgo`, name: 'precedente' }
    const top = (metric: string) => [{ metric: { metricName: metric }, desc: true }]
    // Cinq rapports : le maximum accepté en un seul appel.
    const { reports = [] } = await this.call<{ reports?: GaReport[] }>('batchRunReports', {
      requests: [
        { dateRanges: [current, previous], metrics: metrics('activeUsers', 'sessions', 'screenPageViews', 'averageSessionDuration') },
        { dateRanges: [current], dimensions: [{ name: 'date' }], metrics: metrics('activeUsers', 'screenPageViews') },
        { dateRanges: [current], dimensions: [{ name: 'pagePath' }], metrics: metrics('screenPageViews', 'activeUsers'), orderBys: top('screenPageViews'), limit: String(PAGES_LIMIT) },
        { dateRanges: [current], dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: metrics('sessions'), orderBys: top('sessions') },
        { dateRanges: [current], dimensions: [{ name: 'deviceCategory' }], metrics: metrics('sessions'), orderBys: top('sessions') }
      ]
    })
    const [totals, daily, pages, channels, devices] = reports
    // Avec deux périodes, Google ajoute une dimension « dateRange » portant le nom de la période.
    const rangeIndex = Math.max(0, totals?.dimensionHeaders?.findIndex((h) => h.name === 'dateRange') ?? 0)
    const totalsOf = (name: string): AnalyticsTotals => {
      const row = totals?.rows?.find((r) => dim(r, rangeIndex) === name)
      return { users: num(row, 0), sessions: num(row, 1), views: num(row, 2), avgDuration: num(row, 3) }
    }
    // Google omet les jours sans visite : on les remet à zéro pour que la courbe ne les saute pas.
    const byDate = new Map((daily?.rows ?? []).map((r) => [dim(r), r]))
    const dates = periodDays(days, reports.find((r) => r.metadata?.timeZone)?.metadata?.timeZone ?? 'Europe/Paris', this.now())
    const list = (r: GaReport | undefined) => (r?.rows ?? []).map((row) => ({ name: dim(row), sessions: num(row, 0) }))
    return {
      days,
      from: dates[0],
      to: dates[dates.length - 1],
      totals: totalsOf('actuelle'),
      previous: totalsOf('precedente'),
      daily: dates.map((date) => {
        const row = byDate.get(date.replaceAll('-', ''))
        return { date, users: num(row, 0), views: num(row, 1) }
      }),
      pages: (pages?.rows ?? []).map((r) => ({ path: dim(r), views: num(r, 0), users: num(r, 1) })),
      channels: list(channels),
      devices: list(devices),
      thresholded: reports.some((r) => r.metadata?.subjectToThresholding)
    }
  }
}
