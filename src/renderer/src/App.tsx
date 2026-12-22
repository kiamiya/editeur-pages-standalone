import { useCallback, useEffect, useState } from 'react'
import type { ProjectConfig } from '@shared/model'
import { AppProvider, api, canLeaveProject, errorText, useApp, type Toast } from './state'
import { ContentList } from './views/ContentList'
import { Editor } from './views/Editor'
import { EditorialCalendar } from './views/EditorialCalendar'
import { Taxonomies } from './views/Taxonomies'
import { MediaLibraryView } from './views/MediaLibraryView'
import { SiteImport } from './views/SiteImport'
import { Settings } from './views/Settings'
import { Tools } from './views/Tools'
import { isAvailable, toolFor } from '@shared/catalog'
import { Forms } from './views/Forms'
import { Sections } from './views/Sections'
import { AssistantIa } from './views/AssistantIa'
import { Stats } from './views/Stats'
import { Updates, useUpdateStatus } from './views/Updates'

export function App() {
  const [project, setProject] = useState<{ root: string; config: ProjectConfig } | null | undefined>(undefined)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [error, setError] = useState('')
  const onToasts = useCallback((fn: (l: Toast[]) => Toast[]) => setToasts(fn), [])

  useEffect(() => {
    void api.project.current().then(setProject)
  }, [])

  const pick = async (how: 'create' | 'open'): Promise<boolean> => {
    const p = await api.project[how]()
    if (p) setProject(p)
    return !!p
  }
  const pickFirst = (how: 'create' | 'open') => {
    setError('')
    pick(how).catch((e) => setError(errorText(e)))
  }

  if (project === undefined) return null
  if (!project)
    return (
      <div className="welcome">
        <h1>Éditeur de pages</h1>
        <p>Composez vos actualités, pages et événements, prévisualisez-les dans l’habillage du site, puis publiez-les.</p>
        <div className="row">
          <button className="primary" onClick={() => pickFirst('create')}>
            Créer un projet
          </button>
          <button onClick={() => pickFirst('open')}>Ouvrir un projet</button>
        </div>
        {error && <p className="error">{error}</p>}
        <p className="muted">Un projet est un dossier sur ce poste. Vos accès aux sites n’y sont jamais enregistrés : vous pouvez l’envoyer à un collègue.</p>
      </div>
    )

  return (
    // key : un autre projet repart d'un état neuf (réglages, contenus, écran), jamais mélangé avec le précédent.
    <AppProvider key={project.root} project={project} onToasts={onToasts}>
      <Shell onSwitch={pick} />
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </AppProvider>
  )
}

function Shell({ onSwitch }: { onSwitch(how: 'create' | 'open'): Promise<boolean> }) {
  const { view, go, config, contents, root, toast } = useApp()
  const switchProject = async (how: 'create' | 'open') => {
    try {
      if (!(await canLeaveProject())) return
      if (await onSwitch(how)) toast(how === 'create' ? 'Nouveau projet créé.' : 'Projet ouvert.', 'success')
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }
  const upd = useUpdateStatus()
  const newVersion = upd && ['available', 'downloading', 'downloaded'].includes(upd.state) ? 1 : undefined
  const site = config.sites.find((s) => s.id === config.activeSiteId) ?? config.sites.find((s) => isAvailable(s.connector))
  const count = (t: string) => contents.filter((c) => c.type === t).length
  const item = (label: string, active: boolean, onClick: () => void, badge?: number) => (
    <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}>
      <span>{label}</span>
      {badge !== undefined && <span className="badge">{badge}</span>}
    </button>
  )
  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Navigation principale">
        <div className="brand" title={root}>
          <strong>{config.name}</strong>
          <small>{site ? `${site.name} · ${toolFor(site.connector).label}` : 'Aucun site cible'}</small>
        </div>
        <div className="nav-group">Projet</div>
        {item('Ouvrir un autre projet…', false, () => void switchProject('open'))}
        {item('Nouveau projet…', false, () => void switchProject('create'))}
        <div className="nav-group">Contenus</div>
        {item('Actualités', view.name === 'list' && view.type === 'article', () => go({ name: 'list', type: 'article' }), count('article'))}
        {item('Pages', view.name === 'list' && view.type === 'page', () => go({ name: 'list', type: 'page' }), count('page'))}
        {item('Agenda', view.name === 'list' && view.type === 'event', () => go({ name: 'list', type: 'event' }), count('event'))}
        {item('Sections et menu', view.name === 'sections', () => go({ name: 'sections' }))}
        {item('Formulaires', view.name === 'forms', () => go({ name: 'forms' }))}
        {item('Calendrier éditorial', view.name === 'calendar', () => go({ name: 'calendar' }))}
        {item('Catégories et tags', view.name === 'taxonomies', () => go({ name: 'taxonomies' }))}
        <div className="nav-group">Ressources</div>
        {item('Médiathèque', view.name === 'media', () => go({ name: 'media' }))}
        {item('Reprise du site existant', view.name === 'import', () => go({ name: 'import' }))}
        {item('Statistiques', view.name === 'stats', () => go({ name: 'stats' }))}
        <div className="nav-group">Configuration</div>
        {item('Outils connectés', view.name === 'tools', () => go({ name: 'tools' }), config.sites.length || undefined)}
        {item('Assistant IA (MCP)', view.name === 'assistant', () => go({ name: 'assistant' }))}
        {item('Mises à jour', view.name === 'updates', () => go({ name: 'updates' }), newVersion)}
        {item('Réglages', view.name === 'settings', () => go({ name: 'settings' }))}
      </nav>
      <main className="content">
        {view.name === 'list' && <ContentList type={view.type} />}
        {view.name === 'edit' && <Editor key={view.id} id={view.id} />}
        {view.name === 'calendar' && <EditorialCalendar />}
        {view.name === 'taxonomies' && <Taxonomies />}
        {view.name === 'media' && <MediaLibraryView />}
        {view.name === 'import' && <SiteImport />}
        {view.name === 'settings' && <Settings />}
        {view.name === 'tools' && <Tools />}
        {view.name === 'forms' && <Forms />}
        {view.name === 'sections' && <Sections />}
        {view.name === 'assistant' && <AssistantIa />}
        {view.name === 'updates' && <Updates />}
        {view.name === 'stats' && <Stats />}
      </main>
    </div>
  )
}
