// Assistant IA (MCP) : l'utilisateur active le serveur MCP de l'éditeur et copie la configuration dans son IA
// (Claude Desktop, Claude Code, Cursor, VS Code…). L'IA peut alors lire et rédiger dans le projet ouvert ;
// pour publier sur le site, l'éditeur demande l'accord de l'utilisateur à chaque fois.
import { useEffect, useState } from 'react'
import type { McpStatusDto } from '@shared/api'
import { api, useApp } from '../state'

const TOOLS_LIST = [
  ['Lire', 'informations du projet, catalogue des blocs, contenus, catégories et tags, médiathèque, formulaires, HTML produit'],
  ['Rédiger', 'créer et modifier actualités, pages et événements (une version est gardée à chaque fois), créer catégories et tags, textes alternatifs et légendes des médias'],
  ['Vérifier', 'contrôles d’avant publication (textes alternatifs, intertitres, vidéos, liens…)'],
  ['Publier', 'brouillon distant, programmation ou publication : l’éditeur vous demande d’accepter à chaque fois']
]

export function AssistantIa() {
  const { toast } = useApp()
  const [st, setSt] = useState<McpStatusDto | null>(null)
  const [port, setPort] = useState('')
  const [showToken, setShowToken] = useState(false)

  useEffect(() => {
    void api.mcp.status().then((s) => {
      setSt(s)
      setPort(String(s.port))
    })
  }, [])
  if (!st) return null

  const apply = async (p: Promise<McpStatusDto>, ok?: string) => {
    const s = await p
    setSt(s)
    setPort(String(s.port))
    if (s.error) toast(s.error, 'error')
    else if (ok) toast(ok, 'success')
  }
  const copy = async (text: string, what: string) => {
    await navigator.clipboard.writeText(text)
    toast(`${what} copié.`, 'success')
  }
  const installDesktop = async () => {
    const r = await api.mcp.installDesktop()
    toast(r.message, r.ok ? 'success' : 'error')
  }
  const hide = (text: string) => (showToken ? text : text.split(st.token).join('••••••••'))

  return (
    <section>
      <header className="page-head">
        <h1>Assistant IA (MCP)</h1>
      </header>

      <div className="panel fields">
        <p>
          Branchez une IA (Claude, Cursor, GitHub Copilot dans VS Code…) sur l’éditeur grâce au protocole MCP. Elle travaille dans le projet ouvert, comme vous : elle peut
          rédiger ou reprendre des contenus, proposer des catégories, écrire les textes alternatifs des images. Rien ne part sur le site sans votre accord.
        </p>
        <label className="inline">
          <input type="checkbox" checked={st.enabled} onChange={(e) => apply(api.mcp.setEnabled(e.target.checked), e.target.checked ? 'Serveur MCP démarré.' : 'Serveur MCP arrêté.')} /> Activer le serveur MCP sur ce poste
        </label>
        <p className={st.error ? 'error' : 'muted'}>
          {st.error ?? (st.running ? `En service à l’adresse ${st.url} (accessible seulement depuis ce poste, avec le jeton).` : 'Arrêté : aucune IA ne peut se connecter.')}
        </p>
        <div className="row">
          <label>
            Port
            <input type="number" min={1024} max={65535} value={port} onChange={(e) => setPort(e.target.value)} style={{ width: '8rem' }} />
          </label>
          <button disabled={port === String(st.port)} onClick={() => apply(api.mcp.setPort(Number(port)), 'Port enregistré.')}>
            Changer le port
          </button>
          <button
            onClick={() => {
              if (confirm('Créer un nouveau jeton ? Les IA déjà branchées devront recevoir la nouvelle configuration.')) void apply(api.mcp.regenerateToken(), 'Nouveau jeton créé.')
            }}
          >
            Nouveau jeton
          </button>
          <label className="inline">
            <input type="checkbox" checked={showToken} onChange={(e) => setShowToken(e.target.checked)} /> Afficher le jeton
          </label>
        </div>
        <p className="muted">L’éditeur doit rester ouvert pendant que l’IA travaille. Le jeton est rangé sur ce poste, jamais dans le dossier de projet : ne le partagez pas.</p>
      </div>

      <div className="panel">
        <h2>Claude Desktop</h2>
        <p>
          <button className="primary" disabled={!st.enabled} onClick={installDesktop}>
            Ajouter l’éditeur à Claude Desktop
          </button>
        </p>
        <p className="muted">
          Le bouton inscrit l’éditeur dans le fichier de configuration de Claude Desktop, <code>%APPDATA%\Claude\claude_desktop_config.json</code>, en gardant vos autres
          réglages (copie de l’ancien fichier en <code>.bak</code>). Ensuite, quittez complètement Claude Desktop (icône près de l’horloge › Quitter) et relancez-le : dans une
          conversation, le bouton « + » › Connecteurs doit afficher « editeur-pages ».
        </p>
        <details>
          <summary>Faire la manipulation à la main</summary>
          <ol>
            <li>
              Ouvrez le fichier <code>%APPDATA%\Claude\claude_desktop_config.json</code> avec le Bloc-notes (collez <code>%APPDATA%\Claude</code> dans la barre d’adresse de
              l’Explorateur). <button className="link" onClick={() => api.mcp.showDesktopConfig()}>Ouvrir le dossier</button>
            </li>
            <li>Collez ce bloc (s’il y a déjà un bloc « mcpServers », ajoutez seulement l’entrée « editeur-pages » dedans), enregistrez, puis relancez Claude Desktop.</li>
          </ol>
          {!showToken && <p className="muted">Le jeton est masqué (••••••••) à l’écran : utilisez le bouton « Copier », qui copie le vrai jeton, ou cochez « Afficher le jeton ».</p>}
          <pre className="code">{hide(st.desktopConfig)}</pre>
          <button onClick={() => copy(st.desktopConfig, 'Bloc de configuration')}>Copier</button>
        </details>
        <p className="muted">En cas de souci, le journal de Claude Desktop est dans <code>%APPDATA%\Claude\logs\mcp-server-editeur-pages.log</code>.</p>
      </div>

      <div className="panel">
        <h2>Claude Code, Cursor, VS Code et IA qui se connectent à une adresse</h2>
        {!showToken && <p className="muted">Le jeton est masqué à l’écran : les boutons « Copier » copient le vrai jeton.</p>}
        <p className="muted">Claude Code, dans un terminal :</p>
        <pre className="code">{hide(st.cliCommand)}</pre>
        <button onClick={() => copy(st.cliCommand, 'Commande')}>Copier la commande</button>
        <p className="muted">Autres outils (fichier de configuration MCP) :</p>
        <pre className="code">{hide(st.httpConfig)}</pre>
        <button onClick={() => copy(st.httpConfig, 'Bloc de configuration')}>Copier</button>
      </div>

      <div className="panel">
        <h2>Ce que l’IA peut faire</h2>
        <ul>
          {TOOLS_LIST.map(([k, v]) => (
            <li key={k}>
              <strong>{k}</strong> : {v}.
            </li>
          ))}
        </ul>
        <p className="muted">
          Elle ne peut ni supprimer un contenu, ni ajouter un fichier à la médiathèque, ni modifier les outils connectés ou les identifiants. Chaque modification crée une
          version restaurable dans l’historique du contenu ; si le contenu est ouvert à l’écran, il se met à jour.
        </p>
      </div>
    </section>
  )
}
