import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { join, resolve } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { ProjectStore } from '../src/main/project/store'
import { MediaLibrary } from '../src/main/media/library'
import { startMcpServer, type RunningMcpServer } from '../src/main/mcp/server'
import type { McpDeps } from '../src/main/mcp/tools'
import { BlockInputError, normalizeBlocks, sameStructure } from '../src/main/mcp/blocks'
import { newHomePage } from '../src/shared/home'
import type { PublishResultDto } from '../src/shared/api'
import { makePng, tempDir } from './helpers'

const TOKEN = 'jeton-de-test-0123456789'

let store: ProjectStore
let library: MediaLibrary
let srv: RunningMcpServer
const changes: string[] = []
const published: unknown[] = []
let answer = false

beforeAll(async () => {
  store = await ProjectStore.create(await tempDir('ed-mcp-'), 'Site test')
  library = new MediaLibrary(store)
  const deps: McpDeps = {
    project: () => ({ store, library }),
    site: async () => ({ name: 'Site de test', baseUrl: 'https://exemple.fr', tool: 'WordPress', capabilities: null }),
    publish: async (req) => {
      published.push(req)
      const content = await store.saveContent({ ...(await store.getContent(req.contentId)), status: 'published', remote: { id: '7', url: 'https://exemple.fr/a' } })
      return { kind: 'published', content, url: 'https://exemple.fr/a' } satisfies PublishResultDto
    },
    confirm: async () => answer,
    changed: (what, id) => void changes.push(`${what}:${id}`),
    version: '0.0.0-test'
  }
  srv = await startMcpServer(deps, { port: 0, token: TOKEN })
})
afterAll(() => srv?.close())

async function connect(mode: 'legacy' | 'auto' = 'auto') {
  const client = new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode } })
  await client.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }))
  return client
}

const text = (r: unknown) => ((r as { content: { text: string }[] }).content[0].text)
const data = (r: unknown) => JSON.parse(text(r))

describe('serveur MCP : accès', () => {
  it('refuse une requête sans jeton ou avec un mauvais jeton', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    for (const auth of [undefined, 'Bearer mauvais']) {
      const r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) }, body })
      expect(r.status).toBe(401)
    }
  })

  it('refuse une page web d’un autre site (rebond DNS)', async () => {
    const r = await fetch(srv.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${TOKEN}`, Origin: 'https://malveillant.example' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } })
    })
    expect(r.status).toBe(403)
  })

  it('parle aux clients récents (2026-07-28) et aux clients 2025', async () => {
    for (const mode of ['auto', 'legacy'] as const) {
      const c = await connect(mode)
      const tools = (await c.listTools()).tools.map((t) => t.name)
      expect(tools).toEqual(expect.arrayContaining(['infos_projet', 'catalogue_blocs', 'lister_contenus', 'creer_contenu', 'modifier_contenu', 'publier_contenu']))
      expect(data(await c.callTool({ name: 'infos_projet', arguments: {} })).projet).toBe('Site test')
      await c.close()
    }
  })
})

describe('serveur MCP : rédaction', () => {
  it('crée une actualité avec des blocs, nettoie le texte riche et crée une version', async () => {
    const c = await connect()
    const cat = data(await c.callTool({ name: 'creer_taxonomie', arguments: { kind: 'category', name: 'Vie du club' } })).cree
    const again = data(await c.callTool({ name: 'creer_taxonomie', arguments: { kind: 'category', name: 'vie du club' } })).existant
    expect(again.id).toBe(cat.id)
    const r = await c.callTool({
      name: 'creer_contenu',
      arguments: {
        type: 'article',
        title: 'Assemblée générale 2027',
        excerpt: 'Résumé',
        categoryIds: [cat.id],
        blocks: [
          { type: 'heading', props: { level: 2, text: 'Ordre du jour' } },
          { type: 'richtext', props: { html: '<p style="color:red" onclick="x()">Bonjour <script>alert(1)</script><strong>à tous</strong></p>' } }
        ]
      }
    })
    const id = data(r).cree.id
    const saved = await store.getContent(id)
    expect(saved.slug).toBe('assemblee-generale-2027')
    expect(saved.blocks).toHaveLength(2)
    expect(saved.blocks.every((b) => b.id)).toBe(true)
    expect((saved.blocks[1].props as { html: string }).html).toBe('<p>Bonjour <strong>à tous</strong></p>')
    expect((await store.listVersions(id))[0].label).toContain('assistant IA')
    expect(changes).toContain(`contents:${id}`)

    const listed = data(await c.callTool({ name: 'lister_contenus', arguments: { recherche: 'à tous' } }))
    expect(listed.contenus.map((x: { id: string }) => x.id)).toEqual([id])
    await c.close()
  })

  it('modifie seulement les champs donnés et refuse un bloc mal formé avec un message clair', async () => {
    const c = await connect()
    const id = data(await c.callTool({ name: 'creer_contenu', arguments: { type: 'page', title: 'Contact' } })).cree.id
    await c.callTool({ name: 'modifier_contenu', arguments: { id, seo: { description: 'Nous écrire' } } })
    const page = await store.getContent(id)
    expect(page.title).toBe('Contact')
    expect(page.seo.description).toBe('Nous écrire')

    const bad = await c.callTool({ name: 'modifier_contenu', arguments: { id, blocks: [{ type: 'heading', props: { level: 7, text: 'x' } }] } })
    expect(bad.isError).toBe(true)
    expect(text(bad)).toContain('blocs[0] (heading)')
    const wrongField = await c.callTool({ name: 'modifier_contenu', arguments: { id, excerpt: 'non' } })
    expect(wrongField.isError).toBe(true)
    const missing = await c.callTool({ name: 'lire_contenu', arguments: { id: 'c_inexistant' } })
    expect(missing.isError).toBe(true)
    await c.close()
  })

  it('signale les problèmes avant publication et renseigne les textes alternatifs', async () => {
    const c = await connect()
    const m = await library.import(await makePng(join(await tempDir(), 'photo.png'), 400, 300))
    const id = data(await c.callTool({ name: 'creer_contenu', arguments: { type: 'article', title: 'Photo', blocks: [{ type: 'image', props: { mediaId: m.id } }] } })).cree.id
    const before = data(await c.callTool({ name: 'verifier_contenu', arguments: { id } }))
    expect(before.publiable).toBe(false)
    expect(data(await c.callTool({ name: 'lister_medias', arguments: { sansTexteAlternatif: true } })).map((x: { id: string }) => x.id)).toContain(m.id)
    await c.callTool({ name: 'modifier_media', arguments: { id: m.id, alt: 'Le bureau du club' } })
    expect(data(await c.callTool({ name: 'verifier_contenu', arguments: { id } })).publiable).toBe(true)
    expect(text(await c.callTool({ name: 'apercu_html', arguments: { id } }))).toContain('alt="Le bureau du club"')
    await c.close()
  })

  it('ne publie que si l’utilisateur accepte dans l’application', async () => {
    const c = await connect()
    const id = data(await c.callTool({ name: 'creer_contenu', arguments: { type: 'page', title: 'À publier' } })).cree.id
    answer = false
    const refused = await c.callTool({ name: 'publier_contenu', arguments: { id, status: 'published' } })
    expect(refused.isError).toBe(true)
    expect(published).toHaveLength(0)
    answer = true
    const ok = data(await c.callTool({ name: 'publier_contenu', arguments: { id, status: 'published' } }))
    expect(ok.url).toBe('https://exemple.fr/a')
    expect(published).toEqual([{ contentId: id, status: 'published', publishAt: undefined }])
    await c.close()
  })
})

describe('blocs reçus d’une IA', () => {
  it('contrôle les colonnes et protège les zones de la page d’accueil', () => {
    const cols = normalizeBlocks([{ type: 'columns', props: { count: 2 }, children: [{ type: 'section', props: {}, children: [] }, { type: 'section', props: {}, children: [{ type: 'quote', props: { text: 'x' } }] }] }])
    expect(cols[0].children?.[1].children?.[0].type).toBe('quote')
    expect(() => normalizeBlocks([{ type: 'columns', props: { count: 3 }, children: [] }])).toThrow(BlockInputError)
    expect(() => normalizeBlocks([{ type: 'columns', props: { count: 2 }, children: [{ type: 'quote', props: { text: 'x' } }, { type: 'section', props: {} }] }])).toThrow(/section/)
    expect(() => normalizeBlocks([{ type: 'quote', props: { text: 'x' }, children: [] }])).not.toThrow()
    expect(() => normalizeBlocks([{ type: 'quote', props: { text: 'x' }, children: [{ type: 'quote', props: { text: 'y' } }] }])).toThrow(/contiennent/)
    const home = newHomePage('fr')
    expect(sameStructure(home.blocks, normalizeBlocks(structuredClone(home.blocks)))).toBe(true)
    expect(sameStructure(home.blocks, home.blocks.slice(1))).toBe(false)
  })
})

describe('passerelle stdio (Claude Desktop…)', () => {
  it('relaie les clients stdio récents et 2025 vers le serveur de l’éditeur', async () => {
    for (const mode of ['auto', 'legacy'] as const) {
      const client = new Client({ name: 'desktop', version: '1.0.0' }, { versionNegotiation: { mode } })
      await client.connect(
        new StdioClientTransport({ command: process.execPath, args: [resolve('resources/mcp-bridge.cjs')], env: { EDITEUR_MCP_URL: srv.url, EDITEUR_MCP_TOKEN: TOKEN }, stderr: 'pipe' })
      )
      expect((await client.listTools()).tools.length).toBeGreaterThan(10)
      expect(data(await client.callTool({ name: 'lister_taxonomies', arguments: {} })).categories[0].name).toBe('Vie du club')
      await client.close()
    }
  }, 30000)

  it('explique quoi faire si l’éditeur est fermé', async () => {
    const client = new Client({ name: 'desktop', version: '1.0.0' })
    const t = new StdioClientTransport({ command: process.execPath, args: [resolve('resources/mcp-bridge.cjs')], env: { EDITEUR_MCP_URL: 'http://127.0.0.1:9/mcp', EDITEUR_MCP_TOKEN: TOKEN }, stderr: 'pipe' })
    await expect(client.connect(t)).rejects.toThrow(/ouvrez-le/)
    await client.close().catch(() => undefined)
  }, 30000)
})

describe('ajout à Claude Desktop', () => {
  it('ajoute l’éditeur en gardant les autres serveurs, sans jamais écraser un fichier illisible', async () => {
    const { McpController } = await import('../src/main/mcp/controller')
    const { mkdir, readFile, writeFile } = await import('node:fs/promises')
    const dir = await tempDir('ed-appdata-')
    const ctl = new McpController(join(dir, 'assistant-ia.json'), {} as McpDeps, { exe: 'C:\\Programmes\\Éditeur de pages\\Éditeur de pages.exe', script: 'C:\\x\\mcp-bridge.cjs' })
    expect((await ctl.installInClaudeDesktop(dir)).ok).toBe(false)

    const file = join(dir, 'Claude', 'claude_desktop_config.json')
    await mkdir(join(dir, 'Claude'))
    await writeFile(file, JSON.stringify({ mcpServers: { autre: { command: 'x' } }, preferences: { a: 1 } }))
    const r = await ctl.installInClaudeDesktop(dir)
    expect(r.ok).toBe(true)
    const cfg = JSON.parse(await readFile(file, 'utf8'))
    expect(Object.keys(cfg.mcpServers)).toEqual(['autre', 'editeur-pages'])
    expect(cfg.preferences).toEqual({ a: 1 })
    expect(cfg.mcpServers['editeur-pages'].env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(cfg.mcpServers['editeur-pages'].env.EDITEUR_MCP_TOKEN).toBe((await ctl.status()).token)

    await writeFile(file, '{ cassé')
    expect((await ctl.installInClaudeDesktop(dir)).ok).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('{ cassé')
  })
})
