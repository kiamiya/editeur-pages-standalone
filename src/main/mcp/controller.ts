// Mise en route du serveur MCP depuis l'écran « Assistant IA (MCP) » : réglages du poste, démarrage, arrêt,
// et blocs de configuration à copier dans l'IA. Les réglages (dont le jeton) sont dans le dossier utilisateur
// du poste, jamais dans le dossier de projet.

import type { McpStatusDto } from '@shared/api'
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

  async status(): Promise<McpStatusDto> {
    const s = await loadMcpSettings(this.settingsFile)
    const url = `http://127.0.0.1:${s.port}/mcp`
    const desktop = {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          command: this.bridge.exe,
          args: [this.bridge.script],
          env: { ELECTRON_RUN_AS_NODE: '1', EDITEUR_MCP_URL: url, EDITEUR_MCP_TOKEN: s.token }
        }
      }
    }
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
