// Mise en route du serveur MCP depuis l'écran « Assistant IA (MCP) » : réglages du poste, démarrage, arrêt,
// et blocs de configuration à copier dans l'IA. Les réglages (dont le jeton) sont dans le dossier utilisateur
// du poste, jamais dans le dossier de projet.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { McpStatusDto } from '@shared/api'
import { writeJsonAtomic } from '../project/store'
import { DEFAULT_MCP_PORT, loadMcpSettings, newToken, saveMcpSettings, startMcpServer, type McpSettings, type RunningMcpServer } from './server'
import { MCP_SERVER_NAME, type McpDeps } from './tools'

export class McpController {
  private running: RunningMcpServer | null = null
  private error: string | undefined

  constructor(
    private settingsFile: string,
    private deps: McpDeps,
    /** Exécutable de l'éditeur et passerelle stdio, pour la configuration de Claude Desktop. */
    private bridge: { exe: string; script: string },
    private log: (msg: string) => void = () => undefined
  ) {}

  /** Au lancement de l'application : démarre le serveur s'il était activé. */
  async init(): Promise<void> {
    const s = await loadMcpSettings(this.settingsFile)
    await saveMcpSettings(this.settingsFile, s)
    if (s.enabled) await this.apply(s)
  }

  private async apply(s: McpSettings): Promise<void> {
    await this.stop()
    this.error = undefined
    if (!s.enabled) return
    try {
      this.running = await startMcpServer(this.deps, { port: s.port, token: s.token, onerror: (e) => this.log(`Serveur MCP : ${e.message}`) })
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      this.error = err.code === 'EADDRINUSE' ? `Le port ${s.port} est déjà utilisé sur ce poste : choisissez-en un autre.` : err.message
    }
  }

  async stop(): Promise<void> {
    await this.running?.close().catch(() => undefined)
    this.running = null
  }

  private async update(patch: Partial<McpSettings>): Promise<McpStatusDto> {
    const s = { ...(await loadMcpSettings(this.settingsFile)), ...patch }
    await saveMcpSettings(this.settingsFile, s)
    await this.apply(s)
    return this.status()
  }

  setEnabled = (enabled: boolean) => this.update({ enabled })
  setPort = (port: number) => this.update({ port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_MCP_PORT })
  regenerateToken = () => this.update({ token: newToken() })

  private desktopEntry(s: McpSettings) {
    return { command: this.bridge.exe, args: [this.bridge.script], env: { ELECTRON_RUN_AS_NODE: '1', EDITEUR_MCP_URL: `http://127.0.0.1:${s.port}/mcp`, EDITEUR_MCP_TOKEN: s.token } }
  }

  /**
   * Ajoute (ou met à jour) l'éditeur dans la configuration de Claude Desktop :
   * %APPDATA%\Claude\claude_desktop_config.json. Les autres serveurs et réglages du fichier sont gardés,
   * et l'ancien fichier est copié en .bak. Un fichier illisible n'est jamais écrasé.
   */
  async installInClaudeDesktop(appData: string): Promise<{ ok: boolean; message: string; path: string }> {
    const dir = join(appData, 'Claude')
    const path = join(dir, 'claude_desktop_config.json')
    try {
      await fs.access(dir)
    } catch {
      return { ok: false, path, message: `Claude Desktop ne semble pas installé sur ce poste (dossier ${dir} absent). Installez-le et lancez-le une fois, puis recommencez.` }
    }
    let cfg: Record<string, unknown> = {}
    try {
      const raw = await fs.readFile(path, 'utf8')
      if (raw.trim()) cfg = JSON.parse(raw) as Record<string, unknown>
      await fs.writeFile(`${path}.bak`, raw, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
        return { ok: false, path, message: `Le fichier ${path} est illisible (JSON invalide) : corrigez-le ou collez le bloc à la main. Rien n'a été modifié.` }
    }
    if (typeof cfg !== 'object' || cfg === null || Array.isArray(cfg)) return { ok: false, path, message: `Le fichier ${path} n'a pas la forme attendue : rien n'a été modifié.` }
    const servers = (cfg.mcpServers && typeof cfg.mcpServers === 'object' ? cfg.mcpServers : {}) as Record<string, unknown>
    // Réglages enregistrés d'abord : le jeton écrit chez Claude Desktop est celui que le serveur attendra.
    const settings = await loadMcpSettings(this.settingsFile)
    await saveMcpSettings(this.settingsFile, settings)
    cfg.mcpServers = { ...servers, [MCP_SERVER_NAME]: this.desktopEntry(settings) }
    await writeJsonAtomic(path, cfg)
    return { ok: true, path, message: 'Éditeur ajouté à Claude Desktop. Quittez complètement Claude Desktop (icône près de l’horloge › Quitter) puis relancez-le.' }
  }

  async status(): Promise<McpStatusDto> {
    const s = await loadMcpSettings(this.settingsFile)
    const url = `http://127.0.0.1:${s.port}/mcp`
    const desktop = { mcpServers: { [MCP_SERVER_NAME]: this.desktopEntry(s) } }
    const http = { mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url, headers: { Authorization: `Bearer ${s.token}` } } } }
    return {
      enabled: s.enabled,
      running: !!this.running,
      port: s.port,
      url,
      token: s.token,
      error: this.error,
      desktopConfig: JSON.stringify(desktop, null, 2),
      httpConfig: JSON.stringify(http, null, 2),
      cliCommand: `claude mcp add --transport http ${MCP_SERVER_NAME} ${url} --header "Authorization: Bearer ${s.token}"`
    }
  }
}
