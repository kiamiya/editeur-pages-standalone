import { describe, expect, it } from 'vitest'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { GoogleAnalytics, parseServiceAccount } from '../src/main/analytics/google'
import { channelLabel, contentsByPath, evolution, normalizePropertyId, periodDays, propertyIdIssue } from '../src/shared/analytics'
import { article, fakeFetch, type Call } from './helpers'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const keyFile = { type: 'service_account', client_email: 'stats@projet.iam.gserviceaccount.com', private_key: privateKey, private_key_id: 'k1', token_uri: 'https://malveillant.example/token' }
const key = parseServiceAccount(JSON.stringify(keyFile))
const NOW = new Date('2026-12-22T10:00:00Z')

const row = (dims: string[], values: (number | string)[]) => ({ dimensionValues: dims.map((value) => ({ value })), metricValues: values.map((v) => ({ value: String(v) })) })
const token = { json: { access_token: 'acces', expires_in: 3600 } }
const isToken = (c: Call) => c.url === 'https://oauth2.googleapis.com/token'
const client = (api: (c: Call) => { status?: number; json?: unknown } | undefined) => {
  const f = fakeFetch((c) => (isToken(c) ? token : api(c)))
  return { ga: new GoogleAnalytics(key, '123', f.fn, () => NOW), calls: f.calls }
}

describe('Google Analytics : clé d’accès', () => {
  it('n’accepte qu’une clé de compte de service lisible', () => {
    expect(key).toEqual({ client_email: keyFile.client_email, private_key: privateKey, private_key_id: 'k1' })
    expect(() => parseServiceAccount('pas du json')).toThrow('.json valide')
    expect(() => parseServiceAccount('null')).toThrow('compte de service')
    expect(() => parseServiceAccount('{"installed":{"client_id":"x"}}')).toThrow('compte de service')
    expect(() => parseServiceAccount(JSON.stringify({ ...keyFile, private_key: 'abîmée' }))).toThrow('illisible')
  })

  it('signe une demande de jeton en lecture seule, toujours chez Google, et réutilise le jeton', async () => {
    const { ga, calls } = client(() => ({ json: { rows: [row([], [42])] } }))
    expect(await ga.test()).toBe(42)
    await ga.test()
    const asked = calls.filter(isToken)
    expect(asked).toHaveLength(1)
    expect(calls.some((c) => c.url.includes('malveillant'))).toBe(false)
    const params = new URLSearchParams(asked[0].body as string)
    expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [head, claims, sig] = params.get('assertion')!.split('.')
    expect(createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, sig, 'base64url')).toBe(true)
    const iat = NOW.getTime() / 1000
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: keyFile.client_email, scope: 'https://www.googleapis.com/auth/analytics.readonly', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600
    })
    expect(calls[1]).toMatchObject({ url: 'https://analyticsdata.googleapis.com/v1beta/properties/123:runReport', headers: { Authorization: 'Bearer acces' } })
  })

  it('explique les refus de Google', async () => {
    const refus = (status: number, error: unknown) => client(() => ({ status, json: { error } })).ga.test()
    await expect(refus(403, { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] })).rejects.toThrow('n’est pas activée')
    await expect(refus(403, { status: 'PERMISSION_DENIED' })).rejects.toThrow(keyFile.client_email)
    await expect(refus(429, {})).rejects.toThrow('quota')
    await expect(refus(503, {})).rejects.toThrow('quelques minutes')
    const jeton = (description: string) => new GoogleAnalytics(key, '123', fakeFetch(() => ({ status: 400, json: { error: 'invalid_grant', error_description: description } })).fn).test()
    await expect(jeton('Invalid JWT Signature.')).rejects.toThrow('nouvelle clé')
    await expect(jeton('Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe.')).rejects.toThrow('horloge')
    const horsLigne = (async () => { throw new TypeError('net::ERR_INTERNET_DISCONNECTED') }) as unknown as typeof fetch
    await expect(new GoogleAnalytics(key, '123', horsLigne).test()).rejects.toThrow('connexion internet')
  })
})

describe('Google Analytics : rapport', () => {
  it('assemble les cinq rapports, compare les périodes et remet à zéro les jours absents', async () => {
    const { ga, calls } = client(() => ({
      json: {
        reports: [
          // La période précédente arrive en premier : l'ordre des lignes n'est pas garanti.
          { dimensionHeaders: [{ name: 'dateRange' }], rows: [row(['precedente'], [50, 60, 200, 30]), row(['actuelle'], [100, 120, 300, 95.5])], metadata: { timeZone: 'Europe/Paris', subjectToThresholding: true } },
          { rows: [row(['20261221'], [10, 30]), row(['20261216'], [5, 12])] },
          { rows: [row(['/actualites/noel/'], [80, 40]), row(['/'], [70, 60])] },
          { rows: [row(['Organic Search'], [90]), row(['Direct'], [30])] },
          { rows: [row(['mobile'], [70]), row(['desktop'], [50])] }
        ]
      }
    }))
    const r = await ga.report(7)
    const body = calls[1].body as { requests: { dateRanges: unknown[] }[] }
    expect(calls[1].url).toMatch(/properties\/123:batchRunReports$/)
    expect(body.requests).toHaveLength(5)
    expect(body.requests[0].dateRanges).toEqual([
      { startDate: '7daysAgo', endDate: 'yesterday', name: 'actuelle' },
      { startDate: '14daysAgo', endDate: '8daysAgo', name: 'precedente' }
    ])
    expect(r).toMatchObject({ from: '2026-12-15', to: '2026-12-21', thresholded: true, totals: { users: 100, sessions: 120, views: 300, avgDuration: 95.5 }, previous: { users: 50 } })
    expect(r.daily).toHaveLength(7)
    expect(r.daily[6]).toEqual({ date: '2026-12-21', users: 10, views: 30 })
    expect(r.daily[2]).toEqual({ date: '2026-12-17', users: 0, views: 0 })
    expect(r.pages[0]).toEqual({ path: '/actualites/noel/', views: 80, users: 40 })
    expect(r.devices[0]).toEqual({ name: 'mobile', sessions: 70 })
  })

  it('renvoie des zéros pour une propriété sans aucune visite', async () => {
    const r = await client(() => ({ json: { reports: [{}, {}, {}, {}, {}] } })).ga.report(28)
    expect(r.totals).toEqual({ users: 0, sessions: 0, views: 0, avgDuration: 0 })
    expect(r.daily).toHaveLength(28)
    expect(r.pages).toEqual([])
  })
})

describe('Google Analytics : règles partagées', () => {
  it('distingue l’ID de propriété de l’ID de mesure', () => {
    expect(normalizePropertyId(' properties/123 ')).toBe('123')
    expect(normalizePropertyId('123')).toBe('123')
    expect(normalizePropertyId('G-ABC123')).toBeUndefined()
    expect(propertyIdIssue('G-ABC123')).toContain('ID de mesure')
    expect(propertyIdIssue('UA-1-1')).toContain('Universal Analytics')
    expect(propertyIdIssue('')).toBeUndefined()
  })

  it('arrête la période à hier dans le fuseau de la propriété', () => {
    // 23 h 30 UTC : déjà le 22 à Paris, encore le 21 à New York.
    const now = new Date('2026-12-21T23:30:00Z')
    expect(periodDays(2, 'Europe/Paris', now)).toEqual(['2026-12-20', '2026-12-21'])
    expect(periodDays(2, 'America/New_York', now)).toEqual(['2026-12-19', '2026-12-20'])
  })

  it('retrouve un contenu publié par son chemin, avec ou sans barre finale', () => {
    const find = contentsByPath([article({ id: 'c_a', remote: { id: '1', url: 'https://site.fr/actualit%C3%A9s/noel' } }), article({ id: 'c_b' }), article({ id: 'c_c', remote: { id: '2', url: 'https://site.fr/' } })])
    expect(find('/actualités/noel/')?.id).toBe('c_a')
    expect(find('/index.html')?.id).toBe('c_c')
    expect(find('/autre')).toBeUndefined()
    expect(find('/%E0%A4%A')).toBeUndefined()
  })

  it('calcule l’évolution et traduit les canaux connus', () => {
    expect(evolution(150, 100)).toBe(50)
    expect(evolution(10, 0)).toBeNull()
    expect(channelLabel('Organic Search')).toBe('Moteurs de recherche')
    expect(channelLabel('Canal maison')).toBe('Canal maison')
  })
})
