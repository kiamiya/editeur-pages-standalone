// Réglages du projet : sites cibles et connecteurs, aperçu fidèle, langues, formats imposés, charte, autorisations.
import { useEffect, useState } from 'react'
import type { ConnectorKind, ContentType, MediaFormat, ProjectConfig, SiteConfig } from '@shared/model'
import { newId } from '@shared/util'
import { api, useApp } from '../state'

const CONNECTORS: Record<ConnectorKind, string> = { wordpress: 'WordPress', rest: 'API REST générique', static: 'Export statique (dossier / SFTP)' }

const REST_EXAMPLE = {
  auth: { type: 'bearer' },
  routes: { article: { list: 'GET /api/articles', get: 'GET /api/articles/{id}', create: 'POST /api/articles', update: 'PUT /api/articles/{id}', delete: 'DELETE /api/articles/{id}' } },
  mediaRoute: 'POST /api/media',
  fieldMap: { title: 'title', slug: 'slug', html: 'body', status: 'status', publishAt: 'publish_at', excerpt: 'summary', categories: 'categories', tags: 'tags', coverUrl: 'image' },
  statusMap: { draft: 'draft', published: 'published', scheduled: 'scheduled' },
  response: { id: 'id', url: 'url', modifiedAt: 'updated_at' },
  remoteDrafts: true,
  scheduling: false
}

export function Settings() {
  const { config, saveConfig, toast } = useApp()
  const [cfg, setCfg] = useState<ProjectConfig>(structuredClone(config))
  const dirty = JSON.stringify(cfg) !== JSON.stringify(config)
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

      <SitesPanel cfg={cfg} setCfg={setCfg} dirty={dirty} />
      <TemplatePanel dirty={dirty} />
      <FormatsPanel cfg={cfg} setCfg={setCfg} />
      <ThemePanel cfg={cfg} setCfg={setCfg} />
      <ConsentPanel />
      <BackupPanel />
    </section>
  )
}

function SitesPanel({ cfg, setCfg, dirty }: { cfg: ProjectConfig; setCfg(c: ProjectConfig): void; dirty: boolean }) {
  const { toast } = useApp()
  const updateSite = (s: SiteConfig) => setCfg({ ...cfg, sites: cfg.sites.map((x) => (x.id === s.id ? s : x)) })
  const add = () => {
    const s: SiteConfig = { id: newId('s'), name: 'Site', baseUrl: 'https://', connector: 'wordpress', output: 'html', settings: {} }
    setCfg({ ...cfg, sites: [...cfg.sites, s], activeSiteId: cfg.activeSiteId ?? s.id })
  }
  return (
    <div className="panel">
      <div className="row between">
        <h2>Sites cibles et connecteurs</h2>
        <button onClick={add}>Ajouter un site</button>
      </div>
      <p className="muted">Vos identifiants sont chiffrés sur ce poste (coffre Windows) et ne sont jamais enregistrés dans le dossier de projet.</p>
      {cfg.sites.map((s) => (
        <div key={s.id} className="card fields">
          <div className="row">
            <label className="inline">
              <input type="radio" name="active" checked={(cfg.activeSiteId ?? cfg.sites[0]?.id) === s.id} onChange={() => setCfg({ ...cfg, activeSiteId: s.id })} /> Site actif
            </label>
            <span className="spacer" />
            <button className="link danger" onClick={() => setCfg({ ...cfg, sites: cfg.sites.filter((x) => x.id !== s.id) })}>
              Retirer
            </button>
          </div>
          <div className="row">
            <label>
              Nom
              <input value={s.name} onChange={(e) => updateSite({ ...s, name: e.target.value })} />
            </label>
            <label className="grow">
              Adresse du site
              <input value={s.baseUrl} onChange={(e) => updateSite({ ...s, baseUrl: e.target.value })} />
            </label>
            <label>
              Connecteur
              <select value={s.connector} onChange={(e) => updateSite({ ...s, connector: e.target.value as ConnectorKind, settings: e.target.value === 'rest' ? structuredClone(REST_EXAMPLE) : {} })}>
                {Object.entries(CONNECTORS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Format envoyé
              <select value={s.output} onChange={(e) => updateSite({ ...s, output: e.target.value as 'html' | 'blocks' })}>
                <option value="html">HTML mis en forme</option>
                <option value="blocks" disabled={s.connector !== 'rest'}>
                  Blocs structurés (JSON)
                </option>
              </select>
            </label>
          </div>
          {s.connector === 'wordpress' && <WordPressFields s={s} update={updateSite} />}
          {s.connector === 'rest' && <RestFields s={s} update={updateSite} />}
          {s.connector === 'static' && <StaticFields s={s} update={updateSite} />}
          <SecretField site={s} disabled={dirty} />
          <button
            disabled={dirty}
            title={dirty ? 'Enregistrez d’abord les réglages' : undefined}
            onClick={async () => {
              const r = await api.sites.test(s.id)
              toast(r.message, r.ok ? 'success' : 'error')
            }}
          >
            Tester la connexion
          </button>
        </div>
      ))}
    </div>
  )
}

function WordPressFields({ s, update }: { s: SiteConfig; update(s: SiteConfig): void }) {
  const st = s.settings as { username?: string; apiRoot?: string; eventsRestBase?: string }
  const set = (p: Partial<typeof st>) => update({ ...s, settings: { ...st, ...p } })
  return (
    <div className="row">
      <label>
        Identifiant WordPress
        <input value={st.username ?? ''} onChange={(e) => set({ username: e.target.value })} />
      </label>
      <label>
        Base REST des événements (facultatif)
        <input value={st.eventsRestBase ?? ''} onChange={(e) => set({ eventsRestBase: e.target.value || undefined })} placeholder="ex. evenements" />
      </label>
      <label className="grow">
        Racine de l’API (si différente de /wp-json)
        <input value={st.apiRoot ?? ''} onChange={(e) => set({ apiRoot: e.target.value || undefined })} />
      </label>
    </div>
  )
}

function RestFields({ s, update }: { s: SiteConfig; update(s: SiteConfig): void }) {
  const [text, setText] = useState(JSON.stringify(s.settings, null, 2))
  const [err, setErr] = useState('')
  return (
    <label>
      Paramétrage de l’API (routes, authentification, correspondance des champs)
      <textarea
        className="code"
        rows={16}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          try {
            update({ ...s, settings: JSON.parse(e.target.value) })
            setErr('')
          } catch {
            setErr('JSON invalide')
          }
        }}
      />
      {err && <span className="issue">{err}</span>}
      <small className="muted">
        Routes au format « MÉTHODE /chemin/{'{id}'} ». Types d’authentification : none, bearer, header (avec headerName), basic (avec username). Champs disponibles : title, slug, html, blocks, status, publishAt, excerpt, locale, categories, tags, coverId, coverUrl, seoTitle, seoDescription, seoImage, startAt, endAt, allDay, location, eventType, registrationUrl, parentId.
      </small>
    </label>
  )
}

function StaticFields({ s, update }: { s: SiteConfig; update(s: SiteConfig): void }) {
  const st = s.settings as { outDir?: string; sftp?: { host: string; port?: number; username: string; remoteDir: string; privateKeyPath?: string } }
  const sftp = st.sftp
  const set = (p: Partial<typeof st>) => update({ ...s, settings: { ...st, ...p } })
  return (
    <div className="fields">
      <label>
        Dossier local de génération
        <input value={st.outDir ?? ''} onChange={(e) => set({ outDir: e.target.value })} placeholder="C:\Users\…\site-export" />
      </label>
      <label className="inline">
        <input type="checkbox" checked={!!sftp} onChange={(e) => set({ sftp: e.target.checked ? { host: '', username: '', remoteDir: '/var/www/html' } : undefined })} /> Déposer aussi sur le serveur par SFTP
      </label>
      {sftp && (
        <div className="row">
          <label>
            Serveur
            <input value={sftp.host} onChange={(e) => set({ sftp: { ...sftp, host: e.target.value } })} />
          </label>
          <label>
            Port
            <input type="number" value={sftp.port ?? 22} onChange={(e) => set({ sftp: { ...sftp, port: Number(e.target.value) } })} style={{ width: 80 }} />
          </label>
          <label>
            Utilisateur
            <input value={sftp.username} onChange={(e) => set({ sftp: { ...sftp, username: e.target.value } })} />
          </label>
          <label>
            Dossier distant
            <input value={sftp.remoteDir} onChange={(e) => set({ sftp: { ...sftp, remoteDir: e.target.value } })} />
          </label>
          <label className="grow">
            Clé privée (facultatif)
            <input value={sftp.privateKeyPath ?? ''} onChange={(e) => set({ sftp: { ...sftp, privateKeyPath: e.target.value || undefined } })} />
          </label>
        </div>
      )}
    </div>
  )
}

function SecretField({ site, disabled }: { site: SiteConfig; disabled: boolean }) {
  const { toast } = useApp()
  const [has, setHas] = useState(false)
  const [value, setValue] = useState('')
  useEffect(() => {
    void api.sites.hasSecret(site.id).then(setHas).catch(() => setHas(false))
  }, [site.id])
  const label = site.connector === 'wordpress' ? 'Mot de passe d’application WordPress' : site.connector === 'rest' ? 'Jeton ou clé d’API' : 'Mot de passe SFTP (ou phrase de passe de la clé)'
  return (
    <label>
      {label} {has && <span className="tag">enregistré</span>}
      <div className="row">
        <input type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder={has ? '••••••••' : ''} autoComplete="off" />
        <button
          disabled={disabled || !value}
          onClick={async () => {
            try {
              await api.sites.setSecret(site.id, value)
              setValue('')
              setHas(true)
              toast('Identifiant chiffré et enregistré sur ce poste.', 'success')
            } catch (e) {
              toast((e as Error).message, 'error')
            }
          }}
        >
          Enregistrer
        </button>
      </div>
    </label>
  )
}

function TemplatePanel({ dirty }: { dirty: boolean }) {
  const { config, toast } = useApp()
  const site = config.sites.find((s) => s.id === config.activeSiteId) ?? config.sites[0]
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

function ConsentPanel() {
  const [list, setList] = useState<Record<string, 'allow' | 'deny'>>({})
  useEffect(() => {
    void api.consent.list().then(setList)
  }, [])
  const entries = Object.entries(list)
  return (
    <div className="panel">
      <h2>Autorisations d’analyse mémorisées</h2>
      {entries.length === 0 ? (
        <p className="muted">Aucune : l’autorisation sera demandée avant chaque analyse.</p>
      ) : (
        <ul>
          {entries.map(([origin, d]) => (
            <li key={origin}>
              {origin} : {d === 'allow' ? 'autorisé' : 'refusé'}{' '}
              <button
                className="link"
                onClick={async () => {
                  await api.consent.forget(origin)
                  setList(await api.consent.list())
                }}
              >
                Oublier
              </button>
            </li>
          ))}
        </ul>
      )}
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
