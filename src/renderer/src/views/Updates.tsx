// Mises à jour de l'éditeur : version installée, vérification à la demande, installation de la nouvelle version
// avec l'accord de l'utilisateur. Les versions proviennent des releases publiées du dépôt GitHub.
import { useEffect, useState } from 'react'
import type { UpdateStatusDto } from '@shared/api'
import { api, useApp } from '../state'

/** État des mises à jour, tenu à jour par le processus principal. */
export function useUpdateStatus(): UpdateStatusDto | null {
  const [st, setSt] = useState<UpdateStatusDto | null>(null)
  useEffect(() => {
    void api.updates.status().then(setSt)
    return api.on('update', (m) => setSt(JSON.parse(m) as UpdateStatusDto))
  }, [])
  return st
}

const dateFr = (iso?: string) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : '')

export function Updates() {
  const { toast } = useApp()
  const st = useUpdateStatus()
  const [busy, setBusy] = useState(false)
  if (!st) return null

  const run = async (p: Promise<unknown>) => {
    setBusy(true)
    try {
      await p
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const a = st.available
  let etat: string
  switch (st.state) {
    case 'disabled':
      etat = 'Les mises à jour ne fonctionnent que dans l’application installée (pas en développement).'
      break
    case 'checking':
      etat = 'Recherche d’une nouvelle version…'
      break
    case 'up-to-date':
      etat = 'Vous avez la dernière version.'
      break
    case 'available':
      etat = `La version ${a?.version} est disponible.`
      break
    case 'downloading':
      etat = `Téléchargement de la version ${a?.version} : ${st.percent ?? 0} %`
      break
    case 'downloaded':
      etat = `La version ${a?.version} est prête : redémarrez l’éditeur pour l’installer (sinon, elle s’installera à la fermeture).`
      break
    case 'error':
      etat = st.error ?? 'La vérification a échoué.'
      break
    default:
      etat = 'Pas encore vérifié.'
  }

  return (
    <section>
      <header className="page-head">
        <h1>Mises à jour</h1>
      </header>

      <div className="panel fields">
        <p>
          Version installée : <strong>{st.currentVersion}</strong>
        </p>
        <p className={st.state === 'error' ? 'error' : undefined} role="status">
          {etat}
        </p>
        {st.lastCheck && <p className="muted">Dernière vérification : {dateFr(st.lastCheck)}</p>}
        {st.state === 'downloading' && <progress max={100} value={st.percent ?? 0} style={{ width: '100%' }} />}
        <div className="row">
          {st.state === 'available' && (
            <>
              <button className="primary" disabled={busy} onClick={() => run(api.updates.download())}>
                Installer la version {a?.version}
              </button>
              {st.skippedVersion !== a?.version && (
                <button disabled={busy} onClick={() => run(api.updates.skip(a!.version).then(() => toast('Cette version ne vous sera plus proposée automatiquement.', 'info')))}>
                  Ignorer cette version
                </button>
              )}
            </>
          )}
          {st.state === 'downloaded' && (
            <button className="primary" onClick={() => run(api.updates.install())}>
              Redémarrer et installer
            </button>
          )}
          {!['available', 'downloading', 'downloaded'].includes(st.state) && (
            <button disabled={busy || !st.enabled || st.state === 'checking'} onClick={() => run(api.updates.check())}>
              Rechercher une nouvelle version
            </button>
          )}
        </div>
        <label className="inline">
          <input type="checkbox" checked={st.autoCheck} disabled={!st.enabled} onChange={(e) => run(api.updates.setAutoCheck(e.target.checked))} /> Rechercher automatiquement au démarrage
          puis toutes les 6 heures
        </label>
        <p className="muted">
          Quand une nouvelle version est publiée, l’éditeur vous propose de remplacer la vôtre. Rien n’est téléchargé ni installé sans votre accord. Vos projets, vos
          réglages et vos identifiants sont conservés.
        </p>
      </div>

      {a && a.notes && (
        <div className="panel">
          <h2>Nouveautés de la version {a.version}</h2>
          {a.date && <p className="muted">Publiée le {dateFr(a.date)}</p>}
          <p style={{ whiteSpace: 'pre-wrap' }}>{a.notes}</p>
        </div>
      )}
    </section>
  )
}
