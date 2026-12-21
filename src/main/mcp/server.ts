// Serveur MCP local de l'éditeur : HTTP sur 127.0.0.1 uniquement, protégé par un jeton.
// Les IA qui parlent HTTP (Claude Code, Cursor, VS Code…) s'y connectent directement ; celles qui lancent
// un programme (Claude Desktop…) passent par la passerelle resources/mcp-bridge.cjs.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { createMcpHandler, hostHeaderValidationResponse, localhostAllowedHostnames, originValidationResponse, localhostAllowedOrigins } from '@modelcontextprotocol/server'
import { writeJsonAtomic } from '../project/store'
import { createEditorMcpServer, type McpDeps } from './tools'

export const MCP_PATH = '/mcp'
export const DEFAULT_MCP_PORT = 39217

export interface McpSettings {
  enabled: boolean
  port: number
  /** Jeton d'accès. Rangé dans le dossier utilisateur du poste, jamais dans le projet. */
  token: string
}

export const newToken = () => randomBytes(32).toString('base64url')

export async function loadMcpSettings(file: string): Promise<McpSettings> {
  try {
    const s = JSON.parse(await fs.readFile(file, 'utf8')) as Partial<McpSettings>
    return { enabled: !!s.enabled, port: Number(s.port) || DEFAULT_MCP_PORT, token: s.token || newToken() }
  } catch {
    return { enabled: false, port: DEFAULT_MCP_PORT, token: newToken() }
  }
}

export const saveMcpSettings = (file: string, s: McpSettings) => writeJsonAtomic(file, s)

function sameToken(given: string | undefined, expected: string): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function toWebRequest(req: IncomingMessage, port: number, signal: AbortSignal): Promise<Request> {
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
  const chunks: Buffer[] = []
  if (req.method === 'POST') for await (const c of req) chunks.push(c as Buffer)
  return new Request(`http://127.0.0.1:${port}${req.url ?? '/'}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined, signal })
}

async function sendWebResponse(res: ServerResponse, r: Response): Promise<void> {
  res.statusCode = r.status
  r.headers.forEach((v, k) => res.setHeader(k, v))
  if (!r.body) return void res.end()
  res.flushHeaders()
  const reader = r.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      res.write(value)
    }
  } finally {
    res.end()
  }
}

export interface RunningMcpServer {
  url: string
  port: number
  close(): Promise<void>
}

/** Démarre le serveur. Port 0 : port libre choisi par le système (tests). */
export async function startMcpServer(deps: McpDeps, opts: { port: number; token: string; onerror?: (e: Error) => void }): Promise<RunningMcpServer> {
  const handler = createMcpHandler(() => createEditorMcpServer(deps), { onerror: opts.onerror })
  let port = opts.port
  const plain = (res: ServerResponse, status: number, msg: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...extra })
    res.end(msg)
  }
  const http: Server = createServer((req, res) => {
    void (async () => {
      const path = (req.url ?? '/').split('?')[0]
      if (path !== MCP_PATH) return plain(res, 404, 'Point d’accès MCP : /mcp')
      const auth = req.headers.authorization
      if (!sameToken(auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined, opts.token))
        return plain(res, 401, 'Jeton manquant ou invalide : copiez-le depuis « Assistant IA (MCP) » dans l’éditeur.', { 'WWW-Authenticate': 'Bearer' })
      const abort = new AbortController()
      res.on('close', () => abort.abort())
      const request = await toWebRequest(req, port, abort.signal)
      // Protection contre le rebond DNS : seules les adresses locales sont acceptées.
      const rejected = hostHeaderValidationResponse(request, localhostAllowedHostnames()) ?? originValidationResponse(request, localhostAllowedOrigins())
      await sendWebResponse(res, rejected ?? (await handler.fetch(request)))
    })().catch((e: Error) => {
      opts.onerror?.(e)
      if (!res.headersSent) plain(res, 500, 'Erreur interne du serveur MCP')
      else res.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject)
    http.listen(opts.port, '127.0.0.1', () => {
      http.off('error', reject)
      resolve()
    })
  })
  port = (http.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}${MCP_PATH}`,
    port,
    async close() {
      await handler.close()
      http.closeAllConnections()
      await new Promise<void>((r) => http.close(() => r()))
    }
  }
}
