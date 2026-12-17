// Formulaires (B07) : conception des formulaires de contact et d'inscription.
// L'éditeur ne reçoit ni ne stocke aucune réponse : le site les traite et les envoie à l'adresse destinataire.
import { useEffect, useMemo, useState } from 'react'
import { FIELD_TYPE_LABELS, newField, newForm, renderForm, validateForm, type FormDefinition, type FormFieldType } from '@shared/forms'
import { slugify } from '@shared/util'
import { api, fmtDate, useApp } from '../state'

export function Forms() {
  const { forms, reload, toast, go } = useApp()
  const [current, setCurrent] = useState<FormDefinition | null>(null)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (!current && forms.length) setCurrent(structuredClone(forms[0]))
  }, [forms, current])

  const pick = (f: FormDefinition) => {
    if (dirty && !confirm('Abandonner les modifications non enregistrées ?')) return
    setCurrent(structuredClone(f))
    setDirty(false)
  }
  const create = () => {
    if (dirty && !confirm('Abandonner les modifications non enregistrées ?')) return
    setCurrent(newForm(forms.length ? `Formulaire ${forms.length + 1}` : 'Formulaire de contact'))
    setDirty(true)
  }
  const change = (patch: Partial<FormDefinition>) => {
    setCurrent((f) => (f ? { ...f, ...patch } : f))
    setDirty(true)
  }
  const save = async () => {
    if (!current) return
    try {
      const saved = await api.forms.save(current)
      setCurrent(saved)
      setDirty(false)
      await reload()
      toast('Formulaire enregistré.', 'success')
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  const remove = async () => {
    if (!current) return
    const used = await api.forms.usage(current.id)
    const msg = used.length
      ? `Ce formulaire est inséré dans : ${used.map((u) => u.title || '(sans titre)').join(', ')}. Ces contenus ne pourront plus être publiés tant que le bloc n’est pas changé. Supprimer quand même ?`
      : `Supprimer le formulaire « ${current.name} » ?`
    if (!confirm(msg)) return
    await api.forms.remove(current.id)
    setCurrent(null)
    setDirty(false)
    await reload()
  }

  return (
    <section>
      <header className="page-head">
        <h1>Formulaires</h1>
        <div className="row">
          <button className="primary" onClick={create}>
            Nouveau formulaire
          </button>
        </div>
      </header>
      <p className="muted">
        Concevez ici les formulaires de contact ou d’inscription, puis insérez-les dans une page, une actualité ou un événement avec le bloc « Formulaire ». Les réponses sont reçues par le site et envoyées à l’adresse indiquée : l’éditeur
        n’en conserve aucune.
      </p>
      <div className="forms-layout">
        <ul className="forms-list">
          {forms.map((f) => (
            <li key={f.id}>
              <button className={`nav-like ${current?.id === f.id ? 'on' : ''}`} onClick={() => pick(f)}>
                <strong>{f.name}</strong>
                <small className="muted">
                  {f.fields.length} champ(s) · modifié le {fmtDate(f.updatedAt, false)}
                </small>
              </button>
            </li>
          ))}
          {current && !forms.some((f) => f.id === current.id) && (
            <li>
              <button className="nav-like on">
                <strong>{current.name}</strong>
                <small className="muted">non enregistré</small>
              </button>
            </li>
          )}
          {forms.length === 0 && !current && <li className="empty">Aucun formulaire.</li>}
        </ul>
        {current && <FormDesigner f={current} change={change} dirty={dirty} onSave={save} onRemove={remove} onInsertHelp={() => go({ name: 'list', type: 'page' })} />}
      </div>
    </section>
  )
}

function FormDesigner({ f, change, dirty, onSave, onRemove, onInsertHelp }: { f: FormDefinition; change(p: Partial<FormDefinition>): void; dirty: boolean; onSave(): void; onRemove(): void; onInsertHelp(): void }) {
  const issues = useMemo(() => validateForm(f), [f])
  const html = useMemo(() => renderForm(f), [f])
  const issuesFor = (id: string) => issues.filter((i) => i.fieldId === id)
  const setField = (i: number, patch: Partial<FormDefinition['fields'][number]>) => change({ fields: f.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= f.fields.length) return
    const next = [...f.fields]
    ;[next[i], next[j]] = [next[j], next[i]]
    change({ fields: next })
  }

  return (
    <div className="form-designer">
      <div className="row between">
        <span className="muted small">{dirty ? 'Modifications non enregistrées' : 'Enregistré'}</span>
        <div className="row">
          <button className="link danger" onClick={onRemove}>
            Supprimer
          </button>
          <button onClick={() => api.forms.exportJson(f.id)} disabled={dirty} title="Pour la personne qui met en place le traitement des réponses sur le site">
            Exporter la définition (.json)
          </button>
          <button className="primary" onClick={onSave} disabled={!dirty}>
            Enregistrer
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="two-cols">
          <label>
            Nom du formulaire
            <input value={f.name} onChange={(e) => change({ name: e.target.value, slug: slugify(e.target.value) })} />
          </label>
          <label>
            Identifiant (envoyé au site)
            <input value={f.slug} onChange={(e) => change({ slug: slugify(e.target.value) })} />
          </label>
          <label>
            Adresse e-mail qui reçoit les réponses
            <input type="email" value={f.recipient} onChange={(e) => change({ recipient: e.target.value.trim() })} placeholder="contact@exemple.fr" />
            <small className="muted">Jamais écrite dans la page publiée, pour la protéger des robots collecteurs.</small>
          </label>
          <label>
            Adresse de traitement fournie par le site
            <input value={f.action} onChange={(e) => change({ action: e.target.value.trim() })} placeholder="https://www.exemple.fr/formulaires/envoi" />
          </label>
          <label>
            Libellé du bouton d’envoi
            <input value={f.submitLabel} onChange={(e) => change({ submitLabel: e.target.value })} />
          </label>
          <label>
            Délai minimal de saisie (anti-robot), en secondes
            <input type="number" min={0} max={60} value={f.minDelay} onChange={(e) => change({ minDelay: Number(e.target.value) || 0 })} />
          </label>
        </div>
        <label>
          Message de confirmation
          <textarea rows={2} value={f.confirmation} onChange={(e) => change({ confirmation: e.target.value })} />
        </label>
        <p className="muted small">
          Protection anti-robot invisible : un champ piège caché et ce délai minimal, sans captcha à résoudre. Pas de pièce jointe.
        </p>
      </div>

      <h2>Champs</h2>
      {f.fields.map((x, i) => (
        <div key={x.id} className={`card ${issuesFor(x.id).length ? 'has-issue' : ''}`}>
          <div className="row">
            <label className="grow">
              Libellé
              <input
                value={x.label}
                onChange={(e) => {
                  const auto = slugify(x.label).replace(/-/g, '_')
                  const name = !x.name || x.name === auto || /^champ_/.test(x.name) ? slugify(e.target.value).replace(/-/g, '_') || x.name : x.name
                  setField(i, { label: e.target.value, name })
                }}
              />
            </label>
            <label>
              Type
              <select
                value={x.type}
                onChange={(e) => {
                  const type = e.target.value as FormFieldType
                  setField(i, { type, options: type === 'select' || type === 'checkbox' ? (x.options ?? (type === 'select' ? ['Choix 1', 'Choix 2'] : [])) : undefined })
                }}
              >
                {Object.entries(FIELD_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Nom technique
              <input value={x.name} onChange={(e) => setField(i, { name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} style={{ width: 140 }} />
            </label>
            <label className="inline">
              <input type="checkbox" checked={x.required} onChange={(e) => setField(i, { required: e.target.checked })} /> Obligatoire
            </label>
            <button className="icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Monter">
              ↑
            </button>
            <button className="icon" onClick={() => move(i, 1)} disabled={i === f.fields.length - 1} aria-label="Descendre">
              ↓
            </button>
            <button className="icon danger" onClick={() => change({ fields: f.fields.filter((_, j) => j !== i) })} aria-label="Supprimer le champ">
              ✕
            </button>
          </div>
          {(x.type === 'select' || x.type === 'checkbox') && (
            <label>
              {x.type === 'select' ? 'Choix (un par ligne)' : 'Cases (une par ligne ; laissez vide pour une case unique, ex. consentement)'}
              <textarea rows={3} value={(x.options ?? []).join('\n')} onChange={(e) => setField(i, { options: e.target.value.split('\n') })} />
            </label>
          )}
          <label>
            Aide (facultatif)
            <input value={x.help ?? ''} onChange={(e) => setField(i, { help: e.target.value || undefined })} />
          </label>
          {issuesFor(x.id).map((m) => (
            <p key={m.message} className={m.level === 'error' ? 'issue' : 'warn'}>
              {m.message}
            </p>
          ))}
        </div>
      ))}
      <div className="row">
        {(Object.keys(FIELD_TYPE_LABELS) as FormFieldType[]).map((t) => (
          <button key={t} onClick={() => change({ fields: [...f.fields, newField(t, FIELD_TYPE_LABELS[t])] })}>
            + {FIELD_TYPE_LABELS[t]}
          </button>
        ))}
      </div>

      {issues.filter((i) => !i.fieldId).length > 0 && (
        <ul className="issues">
          {issues
            .filter((i) => !i.fieldId)
            .map((i) => (
              <li key={i.message} className={i.level}>
                {i.message}
              </li>
            ))}
        </ul>
      )}

      <h2>Aperçu</h2>
      <p className="muted small">
        Aperçu sans le style du site. Pour l’insérer, ouvrez une page et ajoutez le bloc « Formulaire ».{' '}
        <button className="link" onClick={onInsertHelp}>
          Aller aux pages
        </button>
      </p>
      {/* HTML produit par l'éditeur lui-même, textes échappés : pas de contenu externe. */}
      <div className="form-preview panel" onSubmitCapture={(e) => e.preventDefault()} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}
