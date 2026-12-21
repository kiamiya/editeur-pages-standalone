#!/usr/bin/env node
// Passerelle stdio -> HTTP du serveur MCP de l'Éditeur de pages.
// Pour les IA qui lancent un programme (Claude Desktop…) au lieu de se connecter à une adresse.
// Lancée avec l'exécutable de l'éditeur en mode Node (ELECTRON_RUN_AS_NODE=1) : rien d'autre à installer.
// Réglages par variables d'environnement : EDITEUR_MCP_URL (adresse du serveur), EDITEUR_MCP_TOKEN (jeton).
// L'éditeur doit être ouvert, avec « Assistant IA (MCP) » activé.
'use strict'

const URL_ = process.env.EDITEUR_MCP_URL || 'http://127.0.0.1:39217/mcp'
const TOKEN = process.env.EDITEUR_MCP_TOKEN || ''
const LEGACY_DEFAULT = '2025-03-26'

/** Version du protocole négociée par « initialize » (clients 2025) ; les clients 2026 la donnent dans chaque requête. */
let legacyVersion

const log = (msg) => process.stderr.write(`[editeur-mcp] ${msg}\n`)
const write = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')

function headerValue(v) {
  const s = String(v)
  return /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(s) && !(s.startsWith('=?base64?') && s.endsWith('?=')) ? s : `=?base64?${Buffer.from(s, 'utf8').toString('base64')}?=`
}

function headersFor(msg) {
  const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  if (TOKEN) h.Authorization = `Bearer ${TOKEN}`
  const meta = msg.params && msg.params._meta
  const modern = meta && meta['io.modelcontextprotocol/protocolVersion']
  const version = modern || (msg.method === 'initialize' ? undefined : legacyVersion || LEGACY_DEFAULT)
  if (version) h['MCP-Protocol-Version'] = version
  if (msg.method) h['Mcp-Method'] = msg.method
  const name = msg.params && (msg.params.name ?? msg.params.uri)
  if (name !== undefined && ['tools/call', 'resources/read', 'prompts/get'].includes(msg.method)) h['Mcp-Name'] = headerValue(name)
  return h
}

function errorFor(msg, message) {
  if (msg.id === undefined) return
  write({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message } })
}

async function forward(msg) {
  let res
  try {
    res = await fetch(URL_, { method: 'POST', headers: headersFor(msg), body: JSON.stringify(msg) })
  } catch {
    return errorFor(msg, 'L’Éditeur de pages ne répond pas : ouvrez-le et activez « Assistant IA (MCP) » dans Configuration.')
  }
  if (res.status === 202) return
  if (res.status === 401) return errorFor(msg, 'Jeton refusé par l’Éditeur de pages : recopiez la configuration depuis « Assistant IA (MCP) ».')
  const type = res.headers.get('content-type') || ''
  if (type.includes('text/event-stream') && res.body) {
    // Flux SSE : chaque « data: » est un message JSON-RPC à transmettre tel quel.
    const decoder = new TextDecoder()
    let buffer = ''
    let data = []
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true })
      let i
      while ((i = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, i).replace(/\r$/, '')
        buffer = buffer.slice(i + 1)
        if (line === '') {
          if (data.length) emit(data.join('\n'), msg)
          data = []
        } else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
      }
    }
    if (data.length) emit(data.join('\n'), msg)
    return
  }
  const text = await res.text()
  if (text.trim()) emit(text, msg)
  else if (!res.ok) errorFor(msg, `Erreur HTTP ${res.status} de l’Éditeur de pages.`)
}

function emit(text, req) {
  let m
  try {
    m = JSON.parse(text)
  } catch {
    return log(`réponse illisible : ${text.slice(0, 200)}`)
  }
  for (const one of Array.isArray(m) ? m : [m]) {
    if (req.method === 'initialize' && one && one.id === req.id && one.result && typeof one.result.protocolVersion === 'string') legacyVersion = one.result.protocolVersion
    write(one)
  }
}

// Lecture ligne à ligne de stdin ; chaque requête est indépendante (le serveur est sans état).
let pending = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  pending += chunk
  let i
  while ((i = pending.indexOf('\n')) >= 0) {
    const line = pending.slice(0, i).trim()
    pending = pending.slice(i + 1)
    if (!line) continue
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON invalide' } })
      continue
    }
    // Réponses du client (rien à faire : le serveur n'envoie pas de requêtes) et annulations sur stdio.
    if (msg.method === undefined || msg.method === 'notifications/cancelled') continue
    forward(msg).catch((e) => errorFor(msg, String(e && e.message ? e.message : e)))
  }
})
process.stdin.on('end', () => process.exit(0))
