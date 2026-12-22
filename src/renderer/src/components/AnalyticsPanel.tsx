// Branchement de Google Analytics dans « Outils connectés » : ID de propriété (dans le projet) et clé d'un
// compte de service (dans le coffre du poste). Lecture seule : rien n'est modifié dans Google Analytics.
import { useEffect, useState } from 'react'
import { normalizePropertyId, propertyIdIssue, type AnalyticsConfig } from '@shared/analytics'
import { newId } from '@shared/util'
import { api, useApp } from '../state'

export function AnalyticsPanel() {
  const { config, saveConfig, go, toast } = useApp()
  const saved = config.analytics?.propertyId ? config.analytics : undefined
  const [draft, setDraft] = useState<AnalyticsConfig | null>(null)
  const [account, setAccount] = useState<string | null>(null)
  const [check, setCheck] = useState<{ ok: boolean; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const id = draft?.id ?? saved?.id

  useEffect(() => {
    if (!id) return setAccount(null)
    void api.analytics.account(id).then(setAccount).catch(() => setAccount(null))
  }, [id])

  const importKey = async () => {
    const r = await api.analytics.importKey(id!)
    if (!r) return
    toast(r.message, r.ok ? 'success' : 'error')
    if (r.account) {
      setAccount(r.account)
      setCheck(null)
    }
  }
  const test = async (cfg: AnalyticsConfig) => {
    setBusy(true)
    try {
      setCheck(await api.analytics.test(cfg))
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    await saveConfig({ ...config, analytics: { ...config.analytics, id: draft!.id, propertyId: normalizePropertyId(draft!.propertyId)! } })
    setDraft(null)
    toast('Google Analytics enregistré.', 'success')
  }
  const cancel = async () => {
    // Premier branchement abandonné : la clé déjà importée ne doit pas rester sur le poste.
    if (!saved) await api.analytics.deleteKey(draft!.id).catch(() => undefined)
    setDraft(null)
    setCheck(null)
  }
  const remove = async () => {
    if (!confirm('Retirer Google Analytics ? La clé d’accès sera effacée de ce poste.')) return
    await saveConfig({ ...config, analytics: saved?.tag && { id: newId('ga'), propertyId: '', tag: saved.tag } })
    setCheck(null)
    toast('Google Analytics retiré.', 'success')
  }

  const issue = draft && propertyIdIssue(draft.propertyId)
  const valid = !!draft && !!normalizePropertyId(draft.propertyId)
  const result = check && <p className={check.ok ? 'small' : 'error small'}>{check.message}</p>

  if (!draft)
    return (
      <div className="panel" id="google-analytics">
        <h2>Statistiques du site : Google Analytics</h2>
        {saved ? (
          <>
            <p>
              Propriété <strong>{saved.propertyId}</strong> ·{' '}
              {account ? <span className="status published">Clé enregistrée</span> : <span className="status scheduled">Clé à importer sur ce poste</span>}
            </p>
            {result}
            <div className="row">
              <button className="primary" disabled={!account} onClick={() => go({ name: 'stats' })}>
                Voir les statistiques
              </button>
              <button disabled={!account || busy} onClick={() => test(saved)}>
                {busy ? 'Test…' : 'Tester la connexion'}
              </button>
              <button onClick={() => setDraft({ ...saved })}>Configurer</button>
              <button className="link danger" onClick={remove}>
                Retirer
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              Affichez dans l’éditeur la fréquentation du site : visiteurs, pages les plus vues, provenance. L’éditeur lit les chiffres sans rien modifier dans Google Analytics.
            </p>
            <button onClick={() => setDraft({ id: config.analytics?.id ?? newId('ga'), propertyId: '' })}>Brancher Google Analytics</button>
          </>
        )}
      </div>
    )

  return (
    <div className="panel fields tool-form" id="google-analytics">
      <h2>{saved ? 'Configurer' : 'Brancher'} : Google Analytics</h2>
      <p className="muted small">Pour qu’il y ait des chiffres à lire, la balise de suivi doit être présente sur le site : voir « Balise de suivi » plus bas.</p>
      <label>
        ID de la propriété *
        <input
          value={draft.propertyId}
          placeholder="123456789"
          onChange={(e) => {
            setDraft({ ...draft, propertyId: e.target.value })
            setCheck(null)
          }}
        />
        {issue ? <span className="issue">{issue}</span> : <small className="muted">Google Analytics › Administration › Détails de la propriété, en haut à droite.</small>}
      </label>
      <div>
        <strong>Clé d’accès *</strong> {account && <span className="tag">enregistrée sur ce poste</span>}
        <div className="row" style={{ marginTop: 4 }}>
          <button onClick={importKey}>{account ? 'Remplacer la clé…' : 'Importer la clé (.json)…'}</button>
        </div>
        {account && (
          <p className="small">
            À ajouter comme « Lecteur » dans Google Analytics : <code>{account}</code>{' '}
            <button className="link" onClick={() => navigator.clipboard.writeText(account).then(() => toast('Adresse copiée.', 'success'))}>
              Copier
            </button>
          </p>
        )}
      </div>
      <details>
        <summary>Où trouver la clé ?</summary>
        <ol>
          <li>
            Dans <button className="link" onClick={() => api.openExternal('https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com')}>Google Cloud</button>, choisissez ou créez un projet, puis activez « Google Analytics Data API ».
          </li>
          <li>
            Ouvrez <button className="link" onClick={() => api.openExternal('https://console.cloud.google.com/iam-admin/serviceaccounts')}>Comptes de service</button>, créez un compte (aucun rôle à donner), puis « Clés › Ajouter une clé › Créer une clé › JSON ». Un fichier se télécharge.
          </li>
          <li>Importez ce fichier ici, puis supprimez-le de vos téléchargements : il donne accès aux statistiques.</li>
          <li>
            Dans <button className="link" onClick={() => api.openExternal('https://analytics.google.com/')}>Google Analytics</button> › Administration › Gestion des accès à la propriété, ajoutez l’adresse du compte de service avec le rôle « Lecteur ».
          </li>
        </ol>
        <p className="muted small">Si Google refuse de créer la clé, c’est une règle de sécurité de l’organisation : son administrateur Google Cloud peut l’autoriser pour ce projet.</p>
      </details>
      <small className="muted">L’ID de propriété est enregistré dans le projet. La clé est chiffrée sur ce poste : chaque collègue importe la sienne ou la même.</small>
      {result}
      <div className="row">
        <button className="primary" disabled={!valid || busy} onClick={save}>
          Enregistrer
        </button>
        <button disabled={!valid || !account || busy} onClick={() => test(draft)}>
          {busy ? 'Test…' : 'Tester la connexion'}
        </button>
        <button className="link" onClick={cancel}>
          Annuler
        </button>
      </div>
    </div>
  )
}
