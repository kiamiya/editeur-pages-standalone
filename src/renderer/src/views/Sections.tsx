// Sections et menu (B05) : arborescence des pages, ajout d'une nouvelle rubrique et ordre du menu du site.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Page } from '@shared/model'
import { childPages, movePage, nextMenuOrder } from '@shared/menu'
import { slugify } from '@shared/util'
import { STATUS_LABELS, api, useApp } from '../state'
import { newContent } from './ContentList'

export function Sections() {
  const { contents, config, saveConfig, reload, toast, go } = useApp()
  const pages = useMemo(() => contents.filter((c): c is Page => c.type === 'page'), [contents])
  const home = pages.find((p) => p.home)
  // Une page dont la parente a été supprimée est rattachée au premier niveau.
  const others = useMemo(() => {
    const list = pages.filter((p) => !p.home)
    const ids = new Set(list.map((p) => p.id))
    return list.map((p) => (p.parentId && !ids.has(p.parentId) ? { ...p, parentId: undefined } : p))
  }, [pages])
  const site = config.sites.find((s) => s.id === config.activeSiteId) ?? config.sites[0]
  const [busy, setBusy] = useState(false)

  const savePages = async (list: Page[]) => {
    for (const p of list) await api.contents.autosave(p)
    await reload()
  }

  const toggleMenu = (p: Page, show: boolean) =>
    savePages([{ ...p, menu: { ...p.menu, show, order: p.menu?.order ?? nextMenuOrder(others.filter((x) => x.id !== p.id), p.parentId) } }])

  const addChild = async (parent: Page | undefined, title: string) => {
    const page = newContent('page', config.defaultLocale) as Page
    page.title = title
    page.slug = slugify(title)
    page.parentId = parent?.id
    page.menu = { show: true, order: nextMenuOrder(others, parent?.id) }
    await api.contents.save(page, 'Création')
    return page
  }

  const sync = async () => {
    setBusy(true)
    try {
      const r = await api.menu.sync()
      toast(r.message, r.ok ? 'success' : 'error')
    } finally {
      setBusy(false)
    }
  }

  const renderTree = (parentId: string | undefined, depth: number): ReactNode => {
    const list = childPages(others, parentId)
    if (!list.length) return null
    return (
      <ul className="menu-tree">
        {list.map((p, i) => (
          <li key={p.id}>
            <div className={`menu-row ${p.menu?.show ? '' : 'hidden-in-menu'}`}>
              <button className="link strong grow" style={{ textAlign: 'left' }} onClick={() => go({ name: 'edit', id: p.id })}>
                {p.title || '(sans titre)'}
              </button>
              <span className={`status ${p.status}`}>{STATUS_LABELS[p.status]}</span>
              <label className="inline small">
                <input type="checkbox" checked={!!p.menu?.show} onChange={(e) => void toggleMenu(p, e.target.checked)} /> Dans le menu
              </label>
              {p.menu?.show && (
                <input
                  className="menu-label"
                  defaultValue={p.menu.label ?? ''}
                  placeholder={p.title}
                  aria-label={`Libellé dans le menu pour ${p.title}`}
                  onBlur={(e) => e.target.value !== (p.menu?.label ?? '') && void savePages([{ ...p, menu: { ...p.menu!, label: e.target.value || undefined } }])}
                />
              )}
              <button className="icon" disabled={i === 0} aria-label="Monter" onClick={() => void savePages(movePage(others, p.id, -1))}>
                ↑
              </button>
              <button className="icon" disabled={i === list.length - 1} aria-label="Descendre" onClick={() => void savePages(movePage(others, p.id, 1))}>
                ↓
              </button>
              {depth < 3 && (
                <button
                  className="link"
                  onClick={async () => {
                    const title = prompt(`Titre de la sous-page de « ${p.title} »`)
                    if (!title?.trim()) return
                    await addChild(p, title.trim())
                    await reload()
                  }}
                >
                  + Sous-page
                </button>
              )}
            </div>
            {renderTree(p.id, depth + 1)}
          </li>
        ))}
      </ul>
    )
  }

  return (
    <section>
      <header className="page-head">
        <h1>Sections et menu</h1>
        <div className="row">
          {site && (
            <button className="primary" onClick={sync} disabled={busy} title="Envoie l’arborescence ci-dessous au menu de navigation du site">
              {busy ? 'Mise à jour…' : 'Mettre à jour le menu du site'}
            </button>
          )}
        </div>
      </header>
      <p className="muted">
        Une section est une rubrique du site : une page de premier niveau, avec ou sans sous-pages, ajoutée au menu de navigation. L’ordre ci-dessous est celui du menu. Seules les pages publiées figurent dans le menu
        du site.
      </p>

      <NewSection
        onCreate={async (title, subs) => {
          const parent = await addChild(undefined, title)
          for (const s of subs) await addChild(parent, s)
          await reload()
          toast(`Section « ${title} » créée avec ${subs.length} sous-page(s). Rédigez-les puis publiez-les, et mettez à jour le menu du site.`, 'success')
        }}
      />

      {site?.connector === 'wordpress' && <WordPressMenuChoice menuId={(site.settings.menuId as string | undefined) ?? ''} onChange={(menuId) => saveConfig({ ...config, sites: config.sites.map((s) => (s.id === site.id ? { ...s, settings: { ...s.settings, menuId: menuId || undefined } } : s)) })} />}
      {site?.connector === 'rest' && !site.settings.menuRoute && (
        <p className="warn small">Le connecteur REST n’a pas de route de menu : ajoutez « menuRoute » (ex. « PUT /api/menu ») dans ses réglages pour envoyer le menu.</p>
      )}
      {site?.connector === 'static' && <p className="muted small">Export statique : le menu est écrit dans menu.json et menu.html à la racine du site, à inclure par le gabarit.</p>}

      <h2>Arborescence</h2>
      {home && (
        <div className="menu-row">
          <button className="link strong grow" style={{ textAlign: 'left' }} onClick={() => go({ name: 'edit', id: home.id })}>
            {home.title || 'Accueil'}
          </button>
          <span className="tag">page d’accueil</span>
          <span className={`status ${home.status}`}>{STATUS_LABELS[home.status]}</span>
        </div>
      )}
      {others.length ? renderTree(undefined, 0) : <p className="empty">Aucune page. Créez une première section ci-dessus.</p>}
    </section>
  )
}

function NewSection({ onCreate }: { onCreate(title: string, subs: string[]): Promise<void> }) {
  const [title, setTitle] = useState('')
  const [subs, setSubs] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="panel">
      <h2>Nouvelle section</h2>
      <div className="two-cols">
        <label>
          Titre de la section
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex. Nos formations" />
        </label>
        <label>
          Sous-pages (facultatif, une par ligne)
          <textarea rows={3} value={subs} onChange={(e) => setSubs(e.target.value)} placeholder={'Calendrier\nTarifs\nInscription'} />
        </label>
      </div>
      <button
        className="primary"
        disabled={!title.trim() || busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onCreate(
              title.trim(),
              subs
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean)
            )
            setTitle('')
            setSubs('')
          } finally {
            setBusy(false)
          }
        }}
      >
        Créer la section
      </button>
    </div>
  )
}

function WordPressMenuChoice({ menuId, onChange }: { menuId: string; onChange(id: string): void }) {
  const [menus, setMenus] = useState<{ id: string; name: string }[] | null>(null)
  const [message, setMessage] = useState('')
  useEffect(() => {
    void api.menu.siteMenus().then((r) => {
      setMenus(r.menus ?? [])
      if (!r.ok) setMessage(r.message ?? '')
    })
  }, [])
  return (
    <div className="row">
      <label>
        Menu WordPress tenu à jour par l’éditeur
        <select value={menuId} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choisir…</option>
          {(menus ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
          {menuId && menus && !menus.some((m) => m.id === menuId) && <option value={menuId}>Menu n° {menuId}</option>}
        </select>
      </label>
      {menus === null && <span className="muted small">Chargement des menus du site…</span>}
      {message && <span className="warn small">{message}</span>}
      <span className="muted small">Les liens ajoutés à la main dans ce menu sur le site sont conservés.</span>
    </div>
  )
}
