import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Content, ContentType, Media, ProjectConfig, Taxonomy } from '@shared/model'
import type { CapabilitiesDto } from '@shared/api'
import type { FormDefinition } from '@shared/forms'

export const api = window.api

export type View =
  | { name: 'list'; type: ContentType }
  | { name: 'edit'; id: string }
  | { name: 'calendar' }
  | { name: 'taxonomies' }
  | { name: 'media' }
  | { name: 'import' }
  | { name: 'settings' }
  | { name: 'tools' }
  | { name: 'forms' }
  | { name: 'sections' }
  | { name: 'assistant' }
  | { name: 'updates' }
  | { name: 'stats' }

interface AppState {
  root: string
  config: ProjectConfig
  contents: Content[]
  taxonomies: Taxonomy[]
  media: Media[]
  forms: FormDefinition[]
  caps: CapabilitiesDto | null
  view: View
  go(v: View): void
  reload(): Promise<void>
  saveConfig(cfg: ProjectConfig): Promise<void>
  toast(msg: string, kind?: 'info' | 'error' | 'success'): void
}

/** Appelé avant de changer de projet : enregistre la saisie en cours, ou renvoie false pour rester. */
type LeaveGuard = () => boolean | Promise<boolean>
let leaveGuard: LeaveGuard | null = null

/** Déclare la garde de l'écran affiché (un seul écran est monté à la fois). */
export function useLeaveGuard(fn: LeaveGuard) {
  const latest = useRef(fn)
  useEffect(() => {
    latest.current = fn
  })
  useEffect(() => {
    const guard = () => latest.current()
    leaveGuard = guard
    return () => {
      if (leaveGuard === guard) leaveGuard = null
    }
  }, [])
}

export const canLeaveProject = async (): Promise<boolean> => (leaveGuard ? leaveGuard() : true)

export const confirmDiscard = (dirty: boolean): boolean => !dirty || confirm('Abandonner les modifications non enregistrées ?')

/** Message d'une erreur du processus principal, sans le préfixe technique d'Electron. */
export const errorText = (e: unknown): string => (e as Error).message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')

const Ctx = createContext<AppState | null>(null)

export function useApp(): AppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('Contexte absent')
  return v
}

export interface Toast {
  id: number
  msg: string
  kind: 'info' | 'error' | 'success'
}

export function AppProvider({ project, children, onToasts }: { project: { root: string; config: ProjectConfig }; children: ReactNode; onToasts(fn: (l: Toast[]) => Toast[]): void }) {
  const [config, setConfig] = useState(project.config)
  const [contents, setContents] = useState<Content[]>([])
  const [taxonomies, setTaxonomies] = useState<Taxonomy[]>([])
  const [media, setMedia] = useState<Media[]>([])
  const [forms, setForms] = useState<FormDefinition[]>([])
  const [caps, setCaps] = useState<CapabilitiesDto | null>(null)
  const [view, setView] = useState<View>({ name: 'list', type: 'article' })

  const toast = useCallback(
    (msg: string, kind: 'info' | 'error' | 'success' = 'info') => {
      const id = Date.now() + Math.random()
      onToasts((l) => [...l, { id, msg, kind }])
      setTimeout(() => onToasts((l) => l.filter((t) => t.id !== id)), kind === 'error' ? 9000 : 5000)
    },
    [onToasts]
  )

  const reload = useCallback(async () => {
    const [c, t, m, k, f] = await Promise.all([api.contents.list(), api.taxonomies.list(), api.media.list(), api.sites.capabilities(), api.forms.list()])
    setForms(f)
    setContents(c)
    setTaxonomies(t)
    setMedia(m)
    setCaps(k)
  }, [])

  useEffect(() => {
    void reload()
    const off1 = api.on('scheduler', (m) => {
      toast(m, m.startsWith('Échec') ? 'error' : 'success')
      void reload()
    })
    const off2 = api.on('notice', (m) => toast(m, 'info'))
    // Modifications faites par l'assistant IA (serveur MCP) : listes à jour.
    const off3 = api.on('external-change', () => void reload())
    return () => {
      off1()
      off2()
      off3()
    }
  }, [reload, toast])

  const saveConfig = useCallback(
    async (cfg: ProjectConfig) => {
      await api.project.saveConfig(cfg)
      setConfig(cfg)
      setCaps(await api.sites.capabilities())
    },
    []
  )

  return (
    <Ctx.Provider value={{ root: project.root, config, contents, taxonomies, media, forms, caps, view, go: setView, reload, saveConfig, toast }}>
      {children}
    </Ctx.Provider>
  )
}

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Brouillon',
  scheduled: 'Programmé',
  published: 'Publié',
  archived: 'Archivé'
}

export const TYPE_LABELS: Record<ContentType, { one: string; many: string }> = {
  article: { one: 'Actualité', many: 'Actualités' },
  page: { one: 'Page', many: 'Pages' },
  event: { one: 'Événement', many: 'Agenda' }
}

export function fmtDate(iso?: string, withTime = true): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('fr-FR', withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' })
}

/** Valeur pour <input type="datetime-local"> à partir d'un ISO, en heure locale. */
export function toLocalInput(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
export function fromLocalInput(v: string): string | undefined {
  return v ? new Date(v).toISOString() : undefined
}
