// Outils connectés : l'utilisateur branche et configure ici tous ses outils (WordPress, API REST, dossier et SFTP,
// puis Joomla, Drupal, Shopify, Wix, Webflow, Squarespace…). Le formulaire de chaque outil est décrit dans shared/catalog.ts.
// Les identifiants sont chiffrés dans le coffre du poste (DPAPI) et ne sont jamais écrits dans le dossier de projet.
import { useEffect, useState } from 'react'
import type { SiteConfig } from '@shared/model'
import {
  AVAILABILITY_LABELS, FAMILY_LABELS, TOOLS, fieldVisible, getPath, isAvailable, missingFields, setPath, toolFor,
  type Family, type FieldDef, type ToolDescriptor
} from '@shared/catalog'
import { newId } from '@shared/util'
import { api, useApp } from '../state'
import { AnalyticsPanel } from '../components/AnalyticsPanel'
import { AudienceTagPanel } from '../components/AudienceTagPanel'

type Check = { ok: boolean; message: string; at: string }

export function Tools() {
  const { config, saveConfig, toast } = useApp()
  const [editing, setEditing] = useState<{ site: SiteConfig; isNew: boolean } | null>(null)
  const [checks, setChecks] = useState<Record<string, Check>>({})
  const [secrets, setSecrets] = useState<Record<string, boolean>>({})
  const activeId = config.activeSiteId ?? config.sites.find((s) => isAvailable(s.connector))?.id

  useEffect(() => {
    void Promise.all(config.sites.map(async (s) => [s.id, await api.sites.hasSecret(s.id).catch(() => false)] as const)).then((l) => setSecrets(Object.fromEntries(l)))
  }, [config.sites])

  const plug = (tool: ToolDescriptor) => {
    const n = config.sites.filter((s) => s.connector === tool.kind).length
    const site: SiteConfig = {
      id: newId('s'), name: n ? `${tool.label} ${n + 1}` : tool.label, baseUrl: '', connector: tool.kind,
      output: tool.outputs[0], settings: structuredClone(tool.defaults ?? {})
    }
    setEditing({ site, isNew: true })
  }

  const save = async (site: SiteConfig) => {
    const exists = config.sites.some((s) => s.id === site.id)
    const sites = exists ? config.sites.map((s) => (s.id === site.id ? site : s)) : [...config.sites, site]
    const firstUsable = !config.activeSiteId && isAvailable(site.connector)
    await saveConfig({ ...config, sites, activeSiteId: firstUsable ? site.id : config.activeSiteId })
    setEditing(null)
    toast(`${site.name} enregistré.`, 'success')
  }

  const remove = async (site: SiteConfig) => {
    if (!confirm(`Retirer ${site.name} ? Son identifiant sera effacé de ce poste.`)) return
    const sites = config.sites.filter((s) => s.id !== site.id)
    await saveConfig({ ...config, sites, activeSiteId: config.activeSiteId === site.id ? sites.find((s) => isAvailable(s.connector))?.id : config.activeSiteId })
    toast(`${site.name} retiré.`, 'success')
  }

  const test = async (site: SiteConfig) => {
    const r = await api.sites.test(site.id, site)
    setChecks((c) => ({ ...c, [site.id]: { ok: r.ok, message: r.message, at: new Date().toISOString() } }))
    toast(r.message, r.ok ? 'success' : 'error')
  }

  const families = Object.keys(FAMILY_LABELS) as Family[]

  return (
    <section>
      <header className="page-head">
        <h1>Outils connectés</h1>
      </header>
      <p className="muted">
        Branchez ici les sites et services où l’éditeur publie. Vos mots de passe, jetons et clés d’API sont chiffrés sur ce poste (coffre Windows) : ils ne sont jamais écrits
        dans le dossier de projet, qui peut donc être partagé sans donner vos accès.
      </p>

      {editing && (
        <ToolForm
          key={editing.site.id}
          initial={editing.site}
          isNew={editing.isNew}
          onSave={save}
          onTest={test}
          onCancel={async () => {
            if (editing.isNew) await api.sites.deleteSecret(editing.site.id).catch(() => undefined)
            setEditing(null)
          }}
          check={checks[editing.site.id]}
        />
      )}

      <div className="panel">
        <h2>Vos outils</h2>
        {config.sites.length === 0 ? (
          <p className="muted">Aucun outil branché. Choisissez-en un ci-dessous.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Outil</th>
                <th>Adresse</th>
                <th>Identifiant</th>
                <th>Dernier test</th>
                <th>Publication</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {config.sites.map((s) => {
                const tool = toolFor(s.connector)
                const ck = checks[s.id]
                const usable = isAvailable(s.connector)
                return (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong>
                      <div className="muted small">{tool.label}</div>
                    </td>
                    <td className="small">{s.baseUrl || '—'}</td>
                    <td>{!tool.secret ? '—' : secrets[s.id] ? <span className="status published">Enregistré</span> : <span className="status">{tool.secret.optional ? 'Aucun' : 'À saisir'}</span>}</td>
                    <td className="small">{ck ? <span className={ck.ok ? '' : 'error'}>{ck.ok ? 'Réussi' : 'Échec'}</span> : <span className="muted">non testé</span>}</td>
                    <td>
                      {!usable ? (
                        <span className="status scheduled">{AVAILABILITY_LABELS[tool.availability]}</span>
                      ) : activeId === s.id ? (
                        <span className="status published">Publie ici</span>
                      ) : (
                        <button className="link" onClick={() => saveConfig({ ...config, activeSiteId: s.id }).then(() => toast(`Les publications partent désormais vers ${s.name}.`, 'success'))}>
                          Publier ici
                        </button>
                      )}
                    </td>
                    <td className="actions">
                      <button className="link" onClick={() => setEditing({ site: structuredClone(s), isNew: false })}>
                        Configurer
                      </button>
                      {usable && (
                        <button className="link" onClick={() => test(s)}>
                          Tester
                        </button>
                      )}
                      <button className="link danger" onClick={() => remove(s)}>
                        Retirer
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <h2>Brancher un outil</h2>
        {families.map((f) => {
          const tools = TOOLS.filter((t) => t.family === f)
          if (!tools.length) return null
          return (
            <div key={f}>
              <h3>{FAMILY_LABELS[f]}</h3>
              <div className="tool-grid">
                {tools.map((t) => (
                  <div key={t.kind} className="tool-tile">
                    <div className="row between">
                      <strong>{t.label}</strong>
                      <span className={`status ${t.availability === 'disponible' ? 'published' : 'scheduled'}`}>{AVAILABILITY_LABELS[t.availability]}</span>
                    </div>
                    <p className="muted small">{t.description}</p>
                    <button onClick={() => plug(t)} disabled={!!editing || t.availability === 'indisponible'}>
                      {t.availability === 'disponible' ? 'Brancher' : 'Préparer le branchement'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
        <p className="muted small">
          Un outil « prévu » peut déjà être configuré et ses identifiants enregistrés : la publication sera possible dès que son connecteur sera livré, sans rien ressaisir.
        </p>
      </div>

      <AnalyticsPanel />
      <AudienceTagPanel />

      <ConsentPanel />
    </section>
  )
}

function ToolForm({ initial, isNew, onSave, onTest, onCancel, check }: { initial: SiteConfig; isNew: boolean; onSave(s: SiteConfig): Promise<void>; onTest(s: SiteConfig): Promise<void>; onCancel(): void; check?: Check }) {
  const tool = toolFor(initial.connector)
  const [s, setS] = useState<SiteConfig>(initial)
  const [busy, setBusy] = useState(false)
  const missing = missingFields(s.connector, s.baseUrl, s.settings)
  const setting = (key: string, v: unknown) => setS((x) => ({ ...x, settings: setPath(x.settings, key, v) }))
  return (
    <div className="panel fields tool-form">
      <div className="row between">
        <h2>
          {isNew ? 'Brancher' : 'Configurer'} : {tool.label}
        </h2>
        <span className={`status ${tool.availability === 'disponible' ? 'published' : 'scheduled'}`}>{AVAILABILITY_LABELS[tool.availability]}</span>
      </div>
      {tool.availability === 'indisponible' ? (
        <p className="warn">{tool.description}</p>
      ) : tool.availability !== 'disponible' && (
        <p className="warn">Connecteur {AVAILABILITY_LABELS[tool.availability].toLowerCase()}. Vous pouvez enregistrer la configuration dès maintenant ; la publication et le test arriveront avec le connecteur.</p>
      )}
      <div className="row">
        <label>
          Nom
          <input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} />
        </label>
        <label className="grow">
          {tool.urlLabel}
          <input value={s.baseUrl} placeholder={tool.urlPlaceholder} onChange={(e) => setS({ ...s, baseUrl: e.target.value.trim() })} />
        </label>
        {tool.outputs.length > 1 && (
          <label>
            Format envoyé
            <select value={s.output} onChange={(e) => setS({ ...s, output: e.target.value as SiteConfig['output'] })}>
              <option value="html">HTML mis en forme</option>
              <option value="blocks">Blocs structurés (JSON)</option>
            </select>
          </label>
        )}
      </div>
      {tool.fields.filter((f) => fieldVisible(f, s.settings, tool)).map((f) => (
        <Field key={f.key || '_'} f={f} value={getPath(s.settings, f.key) ?? f.default} onChange={(v) => setting(f.key, v)} />
      ))}
      {tool.secret && <SecretField siteId={s.id} label={tool.secret.label} help={tool.secret.help} />}
      {tool.howTo && <small className="muted">{tool.howTo}</small>}
      {missing.length > 0 && <p className="warn small">À compléter : {missing.join(', ')}.</p>}
      {check && <p className={check.ok ? 'small' : 'error small'}>{check.message}</p>}
      <div className="row">
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            await onSave(s).finally(() => setBusy(false))
          }}
        >
          Enregistrer
        </button>
        {tool.availability === 'disponible' && (
          <button
            disabled={busy || missing.length > 0}
            onClick={async () => {
              setBusy(true)
              await onTest(s).finally(() => setBusy(false))
            }}
          >
            {busy ? 'Test…' : 'Tester la connexion'}
          </button>
        )}
        <button className="link" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </div>
  )
}

function Field({ f, value, onChange }: { f: FieldDef; value: unknown; onChange(v: unknown): void }) {
  const help = f.help && <small className="muted">{f.help}</small>
  if (f.kind === 'checkbox')
    return (
      <label className="inline">
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> {f.label}
        {help}
      </label>
    )
  if (f.kind === 'select')
    return (
      <label>
        {f.label}
        <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {f.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {help}
      </label>
    )
  if (f.kind === 'json') return <JsonField f={f} value={value} onChange={onChange} />
  return (
    <label>
      {f.label}
      {f.required && ' *'}
      <div className="row">
        <input
          className="grow"
          type={f.kind === 'number' ? 'number' : 'text'}
          value={value === undefined || value === null ? '' : String(value)}
          placeholder={f.placeholder}
          onChange={(e) => onChange(f.kind === 'number' ? (e.target.value === '' ? undefined : Number(e.target.value)) : e.target.value || undefined)}
        />
        {f.kind === 'path' && (
          <button
            type="button"
            onClick={async () => {
              const p = await api.pickPath(f.pathKind ?? 'file')
              if (p) onChange(p)
            }}
          >
            Parcourir…
          </button>
        )}
      </div>
      {help}
    </label>
  )
}

function JsonField({ f, value, onChange }: { f: FieldDef; value: unknown; onChange(v: unknown): void }) {
  const [text, setText] = useState(JSON.stringify(value ?? {}, null, 2))
  const [err, setErr] = useState('')
  return (
    <label>
      {f.label}
      <textarea
        className="code"
        rows={16}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          try {
            onChange(JSON.parse(e.target.value))
            setErr('')
          } catch {
            setErr('JSON invalide : la dernière version valide sera enregistrée.')
          }
        }}
      />
      {err && <span className="issue">{err}</span>}
      {f.help && <small className="muted">{f.help}</small>}
    </label>
  )
}

function SecretField({ siteId, label, help }: { siteId: string; label: string; help?: string }) {
  const { toast } = useApp()
  const [has, setHas] = useState(false)
  const [value, setValue] = useState('')
  useEffect(() => {
    void api.sites.hasSecret(siteId).then(setHas).catch(() => setHas(false))
  }, [siteId])
  return (
    <label>
      {label} {has && <span className="tag">enregistré sur ce poste</span>}
      <div className="row">
        <input className="grow" type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder={has ? '••••••••' : ''} autoComplete="off" />
        <button
          type="button"
          disabled={!value}
          onClick={async () => {
            try {
              await api.sites.setSecret(siteId, value)
              setValue('')
              setHas(true)
              toast('Identifiant chiffré et enregistré sur ce poste.', 'success')
            } catch (e) {
              toast((e as Error).message, 'error')
            }
          }}
        >
          Enregistrer l’identifiant
        </button>
        {has && (
          <button
            type="button"
            className="link danger"
            onClick={async () => {
              await api.sites.deleteSecret(siteId)
              setHas(false)
              toast('Identifiant effacé de ce poste.', 'success')
            }}
          >
            Effacer
          </button>
        )}
      </div>
      {help && <small className="muted">{help}</small>}
    </label>
  )
}

function ConsentPanel() {
  const [list, setList] = useState<Record<string, { allowedAt: string; purpose: string }>>({})
  useEffect(() => {
    void api.consent.list().then(setList)
  }, [])
  const entries = Object.entries(list)
  return (
    <div className="panel">
      <h2>Sites que l’éditeur peut lire</h2>
      <p className="muted small">
        La première fois que vous demandez à l’éditeur de lire un site (reprise de l’existant, gabarit d’aperçu, récupération de contenus), il vous demande l’autorisation. Votre
        accord est retenu pour ce site ; retirez-le ici pour que la question soit reposée.
      </p>
      {entries.length === 0 ? (
        <p className="muted">Aucun site autorisé pour l’instant.</p>
      ) : (
        <ul>
          {entries.map(([origin, r]) => (
            <li key={origin}>
              {origin}
              {r.allowedAt && <span className="muted small"> (autorisé le {new Date(r.allowedAt).toLocaleDateString('fr-FR')})</span>}{' '}
              <button
                className="link"
                onClick={async () => {
                  await api.consent.forget(origin)
                  setList(await api.consent.list())
                }}
              >
                Retirer l’autorisation
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
