// Catalogue des outils que l'utilisateur peut brancher (panneau « Outils connectés »).
// Chaque entrée décrit le formulaire de configuration : l'interface le construit sans code propre à l'outil.
// Les secrets (mot de passe, jeton, clé d'API) ne figurent jamais dans les réglages : ils vont dans le coffre DPAPI du poste.
import type { ConnectorKind, OutputFormat } from './model'

export type Availability = 'disponible' | 'lot2' | 'lot3'
export type Family = 'cms' | 'headless' | 'commerce' | 'constructeur' | 'api' | 'fichiers'

export interface FieldDef {
  /** Chemin dans `settings`, notation pointée acceptée (ex. « sftp.host »). */
  key: string
  label: string
  kind: 'text' | 'number' | 'select' | 'checkbox' | 'path' | 'json'
  placeholder?: string
  help?: string
  options?: { value: string; label: string }[]
  required?: boolean
  default?: unknown
  /** Champ « path » : ce que le bouton « Parcourir… » sélectionne. */
  pathKind?: 'folder' | 'file'
  /** N'afficher le champ que si un autre champ a l'une de ces valeurs. */
  showIf?: { key: string; values: unknown[] }
}

export interface ToolDescriptor {
  kind: ConnectorKind
  label: string
  family: Family
  availability: Availability
  description: string
  /** Libellé du champ « adresse ». */
  urlLabel: string
  urlPlaceholder: string
  secret?: { label: string; help?: string; optional?: boolean }
  fields: FieldDef[]
  outputs: OutputFormat[]
  /** Réglages initiaux lors du branchement. */
  defaults?: Record<string, unknown>
  /** Où l'utilisateur trouve ses accès (aide affichée sous le formulaire). */
  howTo?: string
}

export const FAMILY_LABELS: Record<Family, string> = {
  cms: 'Gestionnaires de contenu',
  headless: 'CMS headless',
  commerce: 'Boutiques en ligne',
  constructeur: 'Créateurs de sites',
  api: 'API sur mesure',
  fichiers: 'Fichiers et serveurs'
}

export const AVAILABILITY_LABELS: Record<Availability, string> = {
  disponible: 'Disponible',
  lot2: 'Prévu au lot 2',
  lot3: 'Prévu au lot 3'
}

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

const EVENT_MODES = [
  { value: 'none', label: 'Aucune (pas d’événements sur WordPress)' },
  { value: 'tec', label: 'The Events Calendar (API native)' },
  { value: 'cpt', label: 'Autre extension : type personnalisé exposé à l’API (Events Manager, Modern Events Calendar, ACF…)' }
]

export const TOOLS: ToolDescriptor[] = [
  {
    kind: 'wordpress',
    label: 'WordPress',
    family: 'cms',
    availability: 'disponible',
    description: 'Publie actualités, pages et événements par l’API REST intégrée à WordPress. Brouillons partagés et programmation gérés par le site.',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Mot de passe d’application WordPress', help: 'À créer dans WordPress : Utilisateurs › Profil › Mots de passe d’application. Ce n’est pas le mot de passe de connexion.' },
    outputs: ['html'],
    defaults: { events: { mode: 'none' } },
    fields: [
      { key: 'username', label: 'Identifiant WordPress', kind: 'text', required: true },
      { key: 'apiRoot', label: 'Racine de l’API (si différente de /wp-json)', kind: 'text', placeholder: 'https://www.exemple.fr/?rest_route=' },
      { key: 'events.mode', label: 'Extension d’agenda', kind: 'select', options: EVENT_MODES, default: 'none', help: 'WordPress n’a pas de type « événement » : il vient d’une extension. Choisissez celle installée sur le site.' },
      { key: 'events.restBase', label: 'Base REST du type « événement »', kind: 'text', placeholder: 'events', showIf: { key: 'events.mode', values: ['cpt'] }, help: 'Le type doit être exposé à l’API (show_in_rest). Exemple : /wp-json/wp/v2/events → « events ».' },
      { key: 'events.meta.startAt', label: 'Champ du début', kind: 'text', placeholder: '_event_start_local', showIf: { key: 'events.mode', values: ['cpt'] } },
      { key: 'events.meta.endAt', label: 'Champ de la fin', kind: 'text', placeholder: '_event_end_local', showIf: { key: 'events.mode', values: ['cpt'] } },
      { key: 'events.meta.allDay', label: 'Champ « toute la journée »', kind: 'text', showIf: { key: 'events.mode', values: ['cpt'] } },
      { key: 'events.meta.location', label: 'Champ du lieu', kind: 'text', showIf: { key: 'events.mode', values: ['cpt'] } },
      { key: 'events.meta.registrationUrl', label: 'Champ du lien d’inscription', kind: 'text', showIf: { key: 'events.mode', values: ['cpt'] } },
      {
        key: 'events.dateFormat', label: 'Format des dates', kind: 'select', default: 'local', showIf: { key: 'events.mode', values: ['cpt'] },
        options: [
          { value: 'local', label: 'AAAA-MM-JJ HH:MM:SS (heure locale)' },
          { value: 'iso', label: 'ISO 8601 (2026-12-17T21:00:00Z)' },
          { value: 'unix', label: 'Horodatage Unix (secondes)' }
        ],
        help: 'Les champs doivent être enregistrés pour l’API (register_meta avec show_in_rest). Laissez vide un champ que le site n’a pas.'
      }
    ],
    howTo: 'Le compte doit pouvoir publier (rôle Éditeur ou Administrateur). L’adresse doit être en HTTPS.'
  },
  {
    kind: 'rest',
    label: 'API REST générique',
    family: 'api',
    availability: 'disponible',
    description: 'Publie vers un site sur mesure : vous déclarez les routes, l’authentification et la correspondance des champs.',
    urlLabel: 'Adresse de l’API',
    urlPlaceholder: 'https://api.exemple.fr',
    secret: { label: 'Jeton ou clé d’API', optional: true },
    outputs: ['html', 'blocks'],
    defaults: REST_EXAMPLE,
    fields: [
      {
        key: '', label: 'Paramétrage de l’API (routes, authentification, correspondance des champs)', kind: 'json',
        help: 'Routes au format « MÉTHODE /chemin/{id} ». Authentification : none, bearer, header (avec headerName), basic (avec username). Champs : title, slug, html, blocks, status, publishAt, excerpt, locale, categories, tags, coverId, coverUrl, seoTitle, seoDescription, seoImage, startAt, endAt, allDay, location, eventType, registrationUrl, parentId.'
      }
    ]
  },
  {
    kind: 'static',
    label: 'Export statique (dossier et SFTP)',
    family: 'fichiers',
    availability: 'disponible',
    description: 'Génère les pages HTML et les médias dans un dossier, et peut les déposer sur le serveur par SFTP.',
    urlLabel: 'Adresse publique du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Mot de passe SFTP (ou phrase de passe de la clé)', optional: true },
    outputs: ['html'],
    defaults: { sftpEnabled: false, sftp: { port: 22, remoteDir: '/var/www/html' } },
    fields: [
      { key: 'outDir', label: 'Dossier local de génération', kind: 'path', pathKind: 'folder', placeholder: 'C:\\Users\\…\\site-export', required: true },
      { key: 'sftpEnabled', label: 'Déposer aussi sur le serveur par SFTP', kind: 'checkbox' },
      { key: 'sftp.host', label: 'Serveur', kind: 'text', showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'sftp.port', label: 'Port', kind: 'number', default: 22, showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'sftp.username', label: 'Utilisateur', kind: 'text', showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'sftp.remoteDir', label: 'Dossier distant', kind: 'text', default: '/var/www/html', showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'sftp.privateKeyPath', label: 'Clé privée (facultatif)', kind: 'path', pathKind: 'file', showIf: { key: 'sftpEnabled', values: [true] } }
    ]
  },
  {
    kind: 'joomla',
    label: 'Joomla',
    family: 'cms',
    availability: 'lot2',
    description: 'API Web de Joomla 4 et 5 (articles, catégories, médias).',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Jeton d’API Joomla', help: 'Dans Joomla : Utilisateurs › Gérer › votre compte › onglet « Jeton API ».' },
    outputs: ['html'],
    fields: []
  },
  {
    kind: 'drupal',
    label: 'Drupal',
    family: 'cms',
    availability: 'lot2',
    description: 'API JSON:API de Drupal 10 et 11 (nœuds, taxonomies, médias).',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Mot de passe du compte Drupal' },
    outputs: ['html'],
    fields: [
      { key: 'username', label: 'Identifiant Drupal', kind: 'text' },
      { key: 'articleBundle', label: 'Type de contenu des actualités', kind: 'text', default: 'article' },
      { key: 'pageBundle', label: 'Type de contenu des pages', kind: 'text', default: 'page' }
    ]
  },
  {
    kind: 'headless',
    label: 'CMS headless (Strapi, Directus…)',
    family: 'headless',
    availability: 'lot2',
    description: 'Collections d’un CMS headless. En attendant, l’API REST générique couvre la plupart des cas.',
    urlLabel: 'Adresse de l’API',
    urlPlaceholder: 'https://cms.exemple.fr',
    secret: { label: 'Jeton d’API' },
    outputs: ['html', 'blocks'],
    fields: [
      { key: 'product', label: 'Produit', kind: 'select', default: 'strapi', options: [{ value: 'strapi', label: 'Strapi' }, { value: 'directus', label: 'Directus' }, { value: 'autre', label: 'Autre' }] },
      { key: 'articleCollection', label: 'Collection des actualités', kind: 'text', default: 'articles' },
      { key: 'pageCollection', label: 'Collection des pages', kind: 'text', default: 'pages' }
    ]
  },
  {
    kind: 'shopify',
    label: 'Shopify',
    family: 'commerce',
    availability: 'lot3',
    description: 'Blog et pages d’une boutique Shopify (API Admin).',
    urlLabel: 'Adresse de la boutique',
    urlPlaceholder: 'https://ma-boutique.myshopify.com',
    secret: { label: 'Jeton d’accès API Admin', help: 'Créé dans une application personnalisée de la boutique (droits contenus en lecture et écriture).' },
    outputs: ['html'],
    fields: [{ key: 'blogHandle', label: 'Blog des actualités', kind: 'text', default: 'news' }]
  },
  {
    kind: 'wix',
    label: 'Wix',
    family: 'constructeur',
    availability: 'lot3',
    description: 'Blog d’un site Wix. API à vérifier avant le lot 3.',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Clé d’API Wix' },
    outputs: ['html'],
    fields: [
      { key: 'siteId', label: 'Identifiant du site Wix', kind: 'text' },
      { key: 'accountId', label: 'Identifiant du compte Wix', kind: 'text' }
    ]
  },
  {
    kind: 'webflow',
    label: 'Webflow',
    family: 'constructeur',
    availability: 'lot3',
    description: 'Collections CMS d’un site Webflow (API v2).',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Jeton d’API du site Webflow' },
    outputs: ['html'],
    fields: [
      { key: 'siteId', label: 'Identifiant du site Webflow', kind: 'text' },
      { key: 'articleCollectionId', label: 'Collection des actualités', kind: 'text' }
    ]
  },
  {
    kind: 'squarespace',
    label: 'Squarespace',
    family: 'constructeur',
    availability: 'lot3',
    description: 'API à vérifier avant le lot 3 : Squarespace ne permet peut-être pas de publier des articles par API.',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Clé d’API Squarespace' },
    outputs: ['html'],
    fields: []
  }
]

export function toolFor(kind: ConnectorKind): ToolDescriptor {
  const t = TOOLS.find((x) => x.kind === kind)
  if (!t) throw new Error(`Outil inconnu : ${kind}`)
  return t
}

export function isAvailable(kind: ConnectorKind): boolean {
  return toolFor(kind).availability === 'disponible'
}

/** Lecture d'une valeur par chemin pointé ; « » renvoie l'objet entier. */
export function getPath(obj: Record<string, unknown>, path: string): unknown {
  if (!path) return obj
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
}

/** Écriture immuable d'une valeur par chemin pointé ; une valeur vide (undefined ou « ») retire la clé. */
export function setPath(obj: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  if (!path) return (value ?? {}) as Record<string, unknown>
  const [head, ...rest] = path.split('.')
  const copy = { ...obj }
  if (rest.length) {
    const child = copy[head] && typeof copy[head] === 'object' ? (copy[head] as Record<string, unknown>) : {}
    copy[head] = setPath(child, rest.join('.'), value)
  } else if (value === undefined || value === '') delete copy[head]
  else copy[head] = value
  return copy
}

/** Champ visible selon les valeurs actuelles (showIf), en tenant compte des valeurs par défaut. */
export function fieldVisible(f: FieldDef, settings: Record<string, unknown>, tool: ToolDescriptor): boolean {
  if (!f.showIf) return true
  const dep = tool.fields.find((x) => x.key === f.showIf!.key)
  const v = getPath(settings, f.showIf.key) ?? dep?.default
  return f.showIf.values.includes(v)
}

/** Champs obligatoires manquants (libellés), pour prévenir avant le test de connexion. */
export function missingFields(kind: ConnectorKind, baseUrl: string, settings: Record<string, unknown>): string[] {
  const tool = toolFor(kind)
  const out: string[] = []
  if (!/^https?:\/\/[^/]+/.test(baseUrl)) out.push(tool.urlLabel)
  for (const f of tool.fields) if (f.required && fieldVisible(f, settings, tool) && !getPath(settings, f.key)) out.push(f.label)
  return out
}
