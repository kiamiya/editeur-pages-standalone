// Réglages du projet : langues, aperçu fidèle, formats imposés, charte, sauvegarde.
// Les sites cibles, connecteurs, identifiants et autorisations de lecture sont dans « Outils connectés » (Tools.tsx).
import { useEffect, useState } from 'react'
import type { ContentType, MediaFormat, ProjectConfig } from '@shared/model'
import { isAvailable, toolFor } from '@shared/catalog'
import { api, confirmDiscard, useApp, useLeaveGuard } from '../state'

export function Settings() {
  const { config, saveConfig, toast } = useApp()
  const [cfg, setCfg] = useState<ProjectConfig>(structuredClone(config))
  const dirty = JSON.stringify(cfg) !== JSON.stringify(config)
  useLeaveGuard(() => confirmDiscard(dirty))
  const save = async () => {
    await saveConfig(cfg)
    toast('Réglages enregistrés.', 'success')
  }
  return (
    <section>
      <header className="page-head">
        <h1>Réglages</h1>
        <button className="primary" disabled={!dirty} onClick={save}>
          Enregistrer les réglages
        </button>
      </header>

      <div className="panel fields">
        <h2>Projet</h2>
        <label>
          Nom
          <input value={cfg.name} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} />
        </label>
        <label className="inline">
          <input type="checkbox" checked={cfg.multilingual} onChange={(e) => setCfg({ ...cfg, multilingual: e.target.checked })} /> Site multilingue
        </label>
        <label>
          Langues (codes séparés par des virgules, la première est la langue par défaut)
          <input
            value={cfg.locales.join(', ')}
            onChange={(e) => {
              const locales = e.target.value.split(',').map((s) => s.trim()).filter(Boolean)
              setCfg({ ...cfg, locales, defaultLocale: locales[0] ?? 'fr' })
            }}
          />
        </label>
      </div>

      <ToolsPointer />
      <TemplatePanel dirty={dirty} />
      <FormatsPanel cfg={cfg} setCfg={setCfg} />
      <ThemePanel cfg={cfg} setCfg={setCfg} />
      <BackupPanel />
    </section>
  )
}

function TemplatePanel({ dirty }: { dirty: boolean }) {
  const { config, toast } = useApp()
  const site = config.sites.find((s) => s.id === config.activeSiteId) ?? config.sites.find((s) => isAvailable(s.connector))
  const [type, setType] = useState<ContentType>('article')
  const [url, setUrl] = useState('')
  const [selector, setSelector] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setUrl(site?.template?.sourceUrl[type] ?? '')
    setSelector(site?.template?.contentSelector[type] ?? '')
  }, [site, type])
  return (
    <div className="panel fields">
      <h2>Aperçu fidèle : gabarit du site</h2>
      <p className="muted">Indiquez une page existante du site (par exemple une actualité). L’éditeur en garde l’en-tête, le menu, le pied de page et les styles, et y affiche vos contenus. Une maquette HTML de la nouvelle charte fonctionne aussi. L’autorisation d’analyser le site vous sera demandée.</p>
      <div className="row">
        <label>
          Pour
          <select value={type} onChange={(e) => setType(e.target.value as ContentType)}>
            <option value="article">Actualités</option>
            <option value="page">Pages</option>
            <option value="event">Événements</option>
          </select>
        </label>
        <label className="grow">
          Page modèle
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.site.fr/actualites/un-exemple" />
        </label>
        <label>
          Zone de contenu
          <input value={selector} onChange={(e) => setSelector(e.target.value)} placeholder="automatique" />
        </label>
      </div>
      <button
        disabled={dirty || busy || !/^https?:\/\//.test(url)}
        onClick={async () => {
          setBusy(true)
          const r = await api.preview.captureTemplate(type, url, selector || undefined)
          setBusy(false)
          toast(r.message, r.ok ? 'success' : 'error')
        }}
      >
        {busy ? 'Capture…' : 'Capturer le gabarit'}
      </button>
      {site?.template?.capturedAt && <small className="muted">Dernière capture : {new Date(site.template.capturedAt).toLocaleString('fr-FR')}</small>}
    </div>
  )
}

function FormatsPanel({ cfg, setCfg }: { cfg: ProjectConfig; setCfg(c: ProjectConfig): void }) {
  const set = (i: number, p: Partial<MediaFormat>) => setCfg({ ...cfg, mediaFormats: cfg.mediaFormats.map((f, j) => (j === i ? { ...f, ...p } : f)) })
  return (
    <div className="panel">
      <h2>Formats imposés des images</h2>
      <p className="muted">Toutes les images d’un même usage ont la même taille (par exemple tous les logos). Le recadrage suit le point focal choisi dans la médiathèque.</p>
      <table className="table">
        <thead>
          <tr>
            <th>Nom</th>
            <th>Libellé</th>
            <th>Largeur</th>
            <th>Hauteur</th>
            <th>Ajustement</th>
            <th>Poids max (Ko)</th>
          </tr>
        </thead>
        <tbody>
          {cfg.mediaFormats.map((f, i) => (
            <tr key={i}>
              <td>
                <code>{f.name}</code>
              </td>
              <td>
                <input value={f.label} onChange={(e) => set(i, { label: e.target.value })} />
              </td>
              <td>
                <input type="number" value={f.width} onChange={(e) => set(i, { width: Number(e.target.value) })} style={{ width: 90 }} />
              </td>
              <td>
                <input type="number" value={f.height} onChange={(e) => set(i, { height: Number(e.target.value) })} style={{ width: 90 }} />
              </td>
              <td>
                <select value={f.fit} onChange={(e) => set(i, { fit: e.target.value as 'cover' | 'contain' })}>
                  <option value="cover">Recadrer</option>
                  <option value="contain">Image entière</option>
                </select>
              </td>
              <td>
                <input type="number" value={f.maxKb ?? ''} onChange={(e) => set(i, { maxKb: Number(e.target.value) || undefined })} style={{ width: 90 }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ThemePanel({ cfg, setCfg }: { cfg: ProjectConfig; setCfg(c: ProjectConfig): void }) {
  const t = cfg.theme
  return (
    <div className="panel fields">
      <h2>Charte : couleurs et tailles autorisées</h2>
      <p className="muted">Seules ces valeurs sont proposées dans la barre de mise en forme, pour garder un rendu uniforme.</p>
      <div className="row">
        {t.colors.map((c, i) => (
          <label key={i}>
            <input value={c.name} onChange={(e) => setCfg({ ...cfg, theme: { ...t, colors: t.colors.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) } })} />
            <input type="color" value={c.value} onChange={(e) => setCfg({ ...cfg, theme: { ...t, colors: t.colors.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) } })} />
          </label>
        ))}
        <button onClick={() => setCfg({ ...cfg, theme: { ...t, colors: [...t.colors, { name: 'Nouvelle', value: '#000000' }] } })}>+ Couleur</button>
      </div>
      <div className="row">
        {t.fontSizes.map((f, i) => (
          <label key={i}>
            <input value={f.name} onChange={(e) => setCfg({ ...cfg, theme: { ...t, fontSizes: t.fontSizes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) } })} />
            <input value={f.value} onChange={(e) => setCfg({ ...cfg, theme: { ...t, fontSizes: t.fontSizes.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) } })} style={{ width: 90 }} />
          </label>
        ))}
        <button onClick={() => setCfg({ ...cfg, theme: { ...t, fontSizes: [...t.fontSizes, { name: 'Taille', value: '1rem' }] } })}>+ Taille</button>
      </div>
      <label>
        Police de l’aperçu générique
        <input value={t.fontFamily ?? ''} onChange={(e) => setCfg({ ...cfg, theme: { ...t, fontFamily: e.target.value || undefined } })} placeholder="system-ui, sans-serif" />
      </label>
    </div>
  )
}

function BackupPanel() {
  const { toast } = useApp()
  return (
    <div className="panel">
      <h2>Sauvegarde</h2>
      <p className="muted">Copie complète du dossier de projet (contenus, versions, médiathèque, gabarits). Les identifiants ne sont pas inclus.</p>
      <button onClick={async () => (await api.contents.backup()) && toast('Sauvegarde créée.', 'success')}>Sauvegarder le projet…</button>
    </div>
  )
}

function ToolsPointer() {
  const { config, go } = useApp()
  const site = config.sites.find((s) => s.id === config.activeSiteId)
  return (
    <div className="panel">
      <div className="row between">
        <h2>Sites cibles et outils</h2>
        <button onClick={() => go({ name: 'tools' })}>Ouvrir les outils connectés</button>
      </div>
      <p className="muted">
        {site ? `Les publications partent vers ${site.name} (${toolFor(site.connector).label}). ` : 'Aucun site cible : branchez un outil pour publier. '}
        Connecteurs, identifiants et autorisations de lecture se règlent dans « Outils connectés ».
      </p>
    </div>
  )
}
