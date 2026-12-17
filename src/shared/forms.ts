// Formulaires (B07) : définition, contrôles et rendu HTML.
//
// L'éditeur conçoit le formulaire et le publie avec la page. Il ne reçoit, ne stocke ni n'exporte
// aucune réponse : le <form> poste vers l'adresse de traitement indiquée par le site, qui envoie
// le message à l'adresse destinataire. Pas de pièce jointe.
//
// Protection anti-robot invisible (aucun captcha à résoudre) :
// - champ piège `_ed_site`, caché aux personnes et aux lecteurs d'écran, qu'un robot remplit ;
// - horodatage `_ed_t` posé au chargement par le script des blocs : le site refuse un envoi
//   plus rapide que `data-min-delay` secondes.

import { escapeAttr, escapeHtml, newId, slugify } from './util'

export type FormFieldType = 'text' | 'textarea' | 'email' | 'tel' | 'select' | 'checkbox'

export interface FormField {
  id: string
  /** Nom technique envoyé au site (unique dans le formulaire). */
  name: string
  label: string
  type: FormFieldType
  required: boolean
  /** Choix d'une liste ou d'un groupe de cases. Case à cocher sans choix = case unique (ex. consentement). */
  options?: string[]
  help?: string
}

export interface FormDefinition {
  id: string
  name: string
  slug: string
  fields: FormField[]
  /** Adresse e-mail qui reçoit les réponses. Jamais écrite dans la page publiée (collecte par les robots). */
  recipient: string
  /** Adresse de traitement fournie par le site (URL qui reçoit le POST). */
  action: string
  submitLabel: string
  confirmation: string
  /** Délai minimal de saisie, en secondes, en dessous duquel le site considère l'envoi comme robotisé. */
  minDelay: number
  updatedAt: string
}

export const FIELD_TYPE_LABELS: Record<FormFieldType, string> = {
  text: 'Texte court',
  textarea: 'Texte long',
  email: 'E-mail',
  tel: 'Téléphone',
  select: 'Liste de choix',
  checkbox: 'Cases à cocher'
}

const AUTOCOMPLETE: Partial<Record<FormFieldType, string>> = { email: 'email', tel: 'tel' }

export function newField(type: FormFieldType = 'text', label = ''): FormField {
  const f: FormField = { id: newId('f'), name: slugify(label).replace(/-/g, '_') || `champ_${newId().slice(0, 4)}`, label, type, required: false }
  if (type === 'select' || type === 'checkbox') f.options = type === 'select' ? ['Choix 1', 'Choix 2'] : []
  return f
}

/** Formulaire de contact prêt à adapter. */
export function newForm(name = 'Formulaire de contact'): FormDefinition {
  return {
    id: newId('form'),
    name,
    slug: slugify(name),
    recipient: '',
    action: '',
    submitLabel: 'Envoyer',
    confirmation: 'Merci, votre message a bien été envoyé.',
    minDelay: 3,
    updatedAt: new Date().toISOString(),
    fields: [
      { ...newField('text', 'Nom'), name: 'nom', required: true },
      { ...newField('email', 'E-mail'), name: 'email', required: true },
      { ...newField('tel', 'Téléphone'), name: 'telephone' },
      { ...newField('textarea', 'Message'), name: 'message', required: true }
    ]
  }
}

export interface FormIssue {
  level: 'error' | 'warning'
  message: string
  fieldId?: string
}

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/
const NAME_RE = /^[a-z][a-z0-9_]*$/
const RESERVED = new Set(['_ed_form', '_ed_t', '_ed_site'])

export function validateForm(f: FormDefinition): FormIssue[] {
  const issues: FormIssue[] = []
  if (!f.name.trim()) issues.push({ level: 'error', message: 'Le nom du formulaire est obligatoire.' })
  if (!f.slug.trim()) issues.push({ level: 'error', message: 'L’identifiant du formulaire est obligatoire.' })
  if (!f.recipient.trim()) issues.push({ level: 'error', message: 'Indiquez l’adresse e-mail qui reçoit les réponses.' })
  else if (!EMAIL_RE.test(f.recipient.trim())) issues.push({ level: 'error', message: `Adresse e-mail destinataire invalide : ${f.recipient}.` })
  if (!f.action.trim()) issues.push({ level: 'error', message: 'Indiquez l’adresse de traitement fournie par le site.' })
  else if (!/^(https:\/\/|\/)/i.test(f.action.trim()))
    issues.push({ level: 'error', message: 'L’adresse de traitement doit commencer par https:// (ou / pour une adresse du site).' })
  if (f.fields.length === 0) issues.push({ level: 'error', message: 'Le formulaire n’a aucun champ.' })
  if (!f.submitLabel.trim()) issues.push({ level: 'warning', message: 'Bouton d’envoi sans libellé : « Envoyer » sera utilisé.' })
  if (!f.fields.some((x) => x.type === 'email'))
    issues.push({ level: 'warning', message: 'Aucun champ e-mail : le site ne pourra pas répondre à la personne.' })
  const seen = new Set<string>()
  for (const x of f.fields) {
    if (!x.label.trim()) issues.push({ level: 'error', message: 'Un champ n’a pas de libellé (obligatoire pour l’accessibilité).', fieldId: x.id })
    if (!NAME_RE.test(x.name) || RESERVED.has(x.name))
      issues.push({ level: 'error', message: `Nom technique invalide pour « ${x.label || '?'} » : lettres minuscules, chiffres et _ uniquement.`, fieldId: x.id })
    else if (seen.has(x.name)) issues.push({ level: 'error', message: `Deux champs portent le même nom technique « ${x.name} ».`, fieldId: x.id })
    seen.add(x.name)
    if (x.type === 'select' && !(x.options ?? []).some((o) => o.trim()))
      issues.push({ level: 'error', message: `La liste « ${x.label || '?'} » n’a aucun choix.`, fieldId: x.id })
  }
  return issues
}

// ---------- Rendu ----------

function renderField(f: FormField, prefix: string): string {
  const id = `${prefix}-${f.name}`
  const req = f.required ? ' required' : ''
  const star = f.required ? ' <span class="ed-form__req" aria-hidden="true">*</span>' : ''
  const helpId = f.help ? `${id}-aide` : ''
  const described = helpId ? ` aria-describedby="${helpId}"` : ''
  const help = f.help ? `<small id="${helpId}" class="ed-form__help">${escapeHtml(f.help)}</small>` : ''
  const label = `<label for="${id}">${escapeHtml(f.label)}${star}</label>`
  const options = (f.options ?? []).map((o) => o.trim()).filter(Boolean)
  switch (f.type) {
    case 'textarea':
      return `<p class="ed-form__field">${label}<textarea id="${id}" name="${f.name}" rows="5"${req}${described}></textarea>${help}</p>`
    case 'select':
      return (
        `<p class="ed-form__field">${label}<select id="${id}" name="${f.name}"${req}${described}>` +
        `<option value="">Choisir…</option>` +
        options.map((o) => `<option value="${escapeAttr(o)}">${escapeHtml(o)}</option>`).join('') +
        `</select>${help}</p>`
      )
    case 'checkbox':
      if (options.length === 0)
        return `<p class="ed-form__field ed-form__check"><input type="checkbox" id="${id}" name="${f.name}" value="oui"${req}${described}> ${label}${help}</p>`
      return (
        `<fieldset class="ed-form__field ed-form__group"${described}><legend>${escapeHtml(f.label)}${star}</legend>` +
        options.map((o, i) => `<label class="ed-form__check"><input type="checkbox" name="${f.name}[]" value="${escapeAttr(o)}" id="${id}-${i}"> ${escapeHtml(o)}</label>`).join('') +
        `${help}</fieldset>`
      )
    default:
      return `<p class="ed-form__field">${label}<input type="${f.type}" id="${id}" name="${f.name}"${AUTOCOMPLETE[f.type] ? ` autocomplete="${AUTOCOMPLETE[f.type]}"` : ''}${req}${described}>${help}</p>`
  }
}

/** HTML publié du formulaire (spécification HTML du bloc « Formulaire »). */
export function renderForm(f: FormDefinition): string {
  const prefix = `ed-form-${f.slug}`
  const hasRequired = f.fields.some((x) => x.required)
  return (
    `<form class="ed-form" id="${prefix}" action="${escapeAttr(f.action.trim())}" method="post" accept-charset="UTF-8" ` +
    `data-ed-form="${escapeAttr(f.slug)}" data-min-delay="${Math.max(0, Math.round(f.minDelay))}" data-confirmation="${escapeAttr(f.confirmation)}">` +
    `<input type="hidden" name="_ed_form" value="${escapeAttr(f.slug)}">` +
    `<input type="hidden" name="_ed_t" value="">` +
    `<div class="ed-form__hp" aria-hidden="true"><label for="${prefix}-_ed_site">Ne pas remplir ce champ</label>` +
    `<input type="text" id="${prefix}-_ed_site" name="_ed_site" tabindex="-1" autocomplete="off"></div>` +
    (hasRequired ? `<p class="ed-form__note">Les champs marqués d’un astérisque (*) sont obligatoires.</p>` : '') +
    f.fields.map((x) => renderField(x, prefix)).join('') +
    `<p class="ed-form__actions"><button type="submit" class="ed-btn ed-btn--primary">${escapeHtml(f.submitLabel.trim() || 'Envoyer')}</button></p>` +
    `<p class="ed-form__status" role="status" aria-live="polite" hidden></p>` +
    `</form>`
  )
}

/** Définition transmise au site en sortie « blocs » : tout ce qu'il faut pour traiter les réponses. */
export function formForSite(f: FormDefinition) {
  return {
    slug: f.slug,
    name: f.name,
    recipient: f.recipient,
    action: f.action,
    submitLabel: f.submitLabel,
    confirmation: f.confirmation,
    minDelay: f.minDelay,
    fields: f.fields.map(({ name, label, type, required, options, help }) => ({ name, label, type, required, options, help }))
  }
}

export const FORMS_CSS = `
.ed-form{display:flex;flex-direction:column;gap:.75em;max-width:40em}
.ed-form__field{display:flex;flex-direction:column;gap:.25em;margin:0}
.ed-form__field input:not([type=checkbox]),.ed-form__field textarea,.ed-form__field select{font:inherit;padding:.5em;border:1px solid #8c8f94;border-radius:3px}
.ed-form__check{flex-direction:row;align-items:center;gap:.5em;display:flex}
.ed-form__group{border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:.25em}
.ed-form__help,.ed-form__note{font-size:.875em;opacity:.8}
.ed-form__req{color:#b32d2e}
.ed-form__hp{position:absolute!important;left:-10000px;width:1px;height:1px;overflow:hidden}
.ed-form__status{padding:.75em 1em;border-left:4px solid var(--ed-primary,#1d4ed8);background:#f0f6fc}
.ed-form__status.is-error{border-color:#b32d2e;background:#fcf0f1}
`

/** Partie « formulaires » du script des blocs : horodatage anti-robot et envoi sans quitter la page. */
export const FORMS_RUNTIME_JS = `
document.querySelectorAll('form.ed-form').forEach(function(f){
  var t=f.querySelector('input[name="_ed_t"]'); if(t)t.value=String(Date.now());
  f.addEventListener('submit',function(e){
    if(!window.fetch||!window.FormData)return;
    e.preventDefault();
    var st=f.querySelector('.ed-form__status'),btn=f.querySelector('button[type=submit]');
    function show(m,err){if(!st)return;st.textContent=m;st.hidden=false;st.classList.toggle('is-error',!!err);}
    var hp=f.querySelector('input[name="_ed_site"]');
    if(hp&&hp.value){show(f.getAttribute('data-confirmation')||'Merci.');f.reset();return;}
    var min=+f.getAttribute('data-min-delay')||0;
    if(t&&min&&Date.now()-(+t.value)<min*1000){show('Merci de vérifier votre saisie avant l’envoi, puis de réessayer.',true);return;}
    if(btn)btn.disabled=true;
    fetch(f.action,{method:'POST',body:new FormData(f),headers:{Accept:'application/json'}}).then(function(r){
      if(!r.ok)throw new Error(String(r.status));
      show(f.getAttribute('data-confirmation')||'Merci.');f.reset();if(t)t.value=String(Date.now());
    }).catch(function(){show('L’envoi a échoué. Merci de réessayer plus tard.',true);}).then(function(){if(btn)btn.disabled=false;});
  });
});
`
