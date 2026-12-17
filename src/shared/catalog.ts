// Catalogue des outils que l'utilisateur peut brancher (panneau « Outils connectés »).
// Chaque entrée décrit le formulaire de configuration : l'interface le construit sans code propre à l'outil.
// Les secrets (mot de passe, jeton, clé d'API) ne figurent jamais dans les réglages : ils vont dans le coffre DPAPI du poste.
import type { ConnectorKind, OutputFormat } from './model'

export type Availability = 'disponible' | 'lot2' | 'lot3' | 'indisponible'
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
  lot3: 'Prévu au lot 3',
  indisponible: 'Pas d’API de publication'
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
        help: 'Routes au format « MÉTHODE /chemin/{id} » ; menuRoute (facultative) reçoit le menu du site. Authentification : none, bearer, header (avec headerName), basic (avec username). Champs : title, slug, html, blocks, status, publishAt, excerpt, locale, categories, tags, coverId, coverUrl, seoTitle, seoDescription, seoImage, startAt, endAt, allDay, location, eventType, registrationUrl, parentId, inMenu, menuLabel, menuOrder, isHome, date, categoryNames, categorySlugs, tagNames, tagSlugs.'
      }
    ]
  },
  {
    kind: 'static',
    label: 'Export statique (dossier, SFTP, Git)',
    family: 'fichiers',
    availability: 'disponible',
    description: 'Génère les pages HTML et les médias dans un dossier, et peut les déposer sur le serveur par SFTP ou les envoyer dans un dépôt Git (GitHub, GitLab… qui déploie le site).',
    urlLabel: 'Adresse publique du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Mot de passe SFTP (ou phrase de passe de la clé)', optional: true },
    outputs: ['html'],
    defaults: { sftpEnabled: false, sftp: { port: 22, remoteDir: '/var/www/html' }, gitEnabled: false, git: { branch: 'main' } },
    fields: [
      { key: 'outDir', label: 'Dossier local de génération', kind: 'path', pathKind: 'folder', placeholder: 'C:\\Users\\…\\site-export', required: true },
      { key: 'sftpEnabled', label: 'Déposer aussi sur le serveur par SFTP', kind: 'checkbox' },
      { key: 'sftp.host', label: 'Serveur', kind: 'text', showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'sftp.port', label: 'Port', kind: 'number', default: 22, showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'sftp.username', label: 'Utilisateur', kind: 'text', showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'sftp.remoteDir', label: 'Dossier distant', kind: 'text', default: '/var/www/html', showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'sftp.privateKeyPath', label: 'Clé privée (facultatif)', kind: 'path', pathKind: 'file', showIf: { key: 'sftpEnabled', values: [true] } },
      { key: 'gitEnabled', label: 'Envoyer aussi dans un dépôt Git', kind: 'checkbox', help: 'Le dossier devient un dépôt Git : chaque publication fait un commit et l’envoie. Nécessite Git for Windows ; ses identifiants servent à l’envoi.' },
      { key: 'git.remote', label: 'Adresse du dépôt', kind: 'text', placeholder: 'https://github.com/organisation/site.git', help: 'Vide : commits locaux seulement.', showIf: { key: 'gitEnabled', values: [true] } },
      { key: 'git.branch', label: 'Branche', kind: 'text', default: 'main', showIf: { key: 'gitEnabled', values: [true] } },
      { key: 'git.authorName', label: 'Auteur des commits (facultatif)', kind: 'text', showIf: { key: 'gitEnabled', values: [true] } },
      { key: 'git.authorEmail', label: 'Adresse e-mail de l’auteur (facultatif)', kind: 'text', showIf: { key: 'gitEnabled', values: [true] } }
    ]
  },
  {
    kind: 'joomla',
    label: 'Joomla',
    family: 'cms',
    availability: 'disponible',
    description: 'Publie actualités et pages par l’API Web de Joomla 4 et 5 : articles, catégories, tags et images. Brouillons partagés et programmation gérés par le site.',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Jeton d’API Joomla', help: 'Dans Joomla : Utilisateurs › Gérer › votre compte › onglet « Jeton API ». Le compte doit pouvoir créer et publier des articles.' },
    outputs: ['html'],
    defaults: { mediaFolder: 'editeur', language: '*' },
    fields: [
      { key: 'articlesCategoryId', label: 'Catégorie des actualités (identifiant)', kind: 'text', required: true, placeholder: 'ex. 8', help: 'Numéro affiché dans la colonne ID de Contenu › Catégories. Sert aussi de catégorie par défaut.' },
      { key: 'pagesCategoryId', label: 'Catégorie des pages (identifiant)', kind: 'text', placeholder: 'ex. 2', help: 'Joomla n’a pas de type « page » : les pages sont des articles rangés dans cette catégorie.' },
      { key: 'mediaFolder', label: 'Dossier des images', kind: 'text', default: 'editeur', help: 'Sous-dossier de /images où l’éditeur dépose les médias.' },
      { key: 'language', label: 'Langue Joomla', kind: 'text', default: '*', help: '« * » pour toutes les langues, sinon le code de la langue du contenu (ex. fr-FR).' }
    ],
    howTo: 'Activez les extensions « API Web - Contenu », « API Web - Médias » et « Authentification API - Jeton » dans Système › Gérer › Extensions, puis créez le jeton dans votre profil.'
  },
  {
    kind: 'drupal',
    label: 'Drupal',
    family: 'cms',
    availability: 'disponible',
    description: 'Publie actualités, pages et événements par JSON:API (Drupal 10 et 11) : nœuds, taxonomies et images. Brouillons partagés gérés par le site.',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Mot de passe du compte Drupal ou jeton d’accès', help: 'Mot de passe du compte (authentification Basic) ou jeton OAuth (module Simple OAuth).' },
    outputs: ['html'],
    defaults: { auth: 'basic', bundles: { article: 'article', page: 'page' }, textFormat: 'full_html', imageField: 'field_image', tagVocabulary: 'tags', tagField: 'field_tags' },
    fields: [
      { key: 'auth', label: 'Authentification', kind: 'select', default: 'basic', options: [{ value: 'basic', label: 'Identifiant et mot de passe (module Basic Auth)' }, { value: 'bearer', label: 'Jeton OAuth (module Simple OAuth)' }] },
      { key: 'username', label: 'Identifiant Drupal', kind: 'text', required: true, showIf: { key: 'auth', values: ['basic'] } },
      { key: 'bundles.article', label: 'Type de contenu des actualités', kind: 'text', default: 'article' },
      { key: 'bundles.page', label: 'Type de contenu des pages', kind: 'text', default: 'page' },
      { key: 'bundles.event', label: 'Type de contenu des événements (facultatif)', kind: 'text', placeholder: 'ex. evenement' },
      { key: 'eventFields.start', label: 'Événements : champ date de début', kind: 'text', placeholder: 'field_date_debut' },
      { key: 'eventFields.end', label: 'Événements : champ date de fin', kind: 'text', placeholder: 'field_date_fin' },
      { key: 'eventFields.location', label: 'Événements : champ lieu', kind: 'text', placeholder: 'field_lieu' },
      { key: 'textFormat', label: 'Format de texte du corps', kind: 'text', default: 'full_html', help: 'Doit autoriser les balises produites par l’éditeur (figure, img, iframe…).' },
      { key: 'imageField', label: 'Champ image des actualités', kind: 'text', default: 'field_image', help: 'Sert à l’envoi des médias et à l’image de une.' },
      { key: 'categoryVocabulary', label: 'Vocabulaire des catégories (facultatif)', kind: 'text', placeholder: 'ex. rubriques' },
      { key: 'categoryField', label: 'Champ des catégories', kind: 'text', placeholder: 'ex. field_rubrique' },
      { key: 'tagVocabulary', label: 'Vocabulaire des tags', kind: 'text', default: 'tags' },
      { key: 'tagField', label: 'Champ des tags', kind: 'text', default: 'field_tags' },
      { key: 'langcode', label: 'Langue (facultatif)', kind: 'text', placeholder: 'ex. fr' }
    ],
    howTo: 'Activez les modules JSON:API et HTTP Basic Authentication (ou Simple OAuth), puis dans Configuration › Services web › JSON:API, autorisez toutes les opérations (création, mise à jour, suppression).'
  },
  {
    kind: 'headless',
    label: 'CMS headless (Strapi, Directus, Contentful)',
    family: 'headless',
    availability: 'disponible',
    description: 'Publie dans les collections d’un CMS headless, en HTML ou en blocs JSON que le site affiche avec ses propres gabarits.',
    urlLabel: 'Adresse de l’API (Contentful : adresse du site)',
    urlPlaceholder: 'https://cms.exemple.fr',
    secret: { label: 'Jeton d’API', help: 'Strapi : Réglages › Jetons d’API (accès complet ou personnalisé). Directus : jeton statique d’un utilisateur. Contentful : jeton de gestion personnel (CMA).' },
    outputs: ['html', 'blocks'],
    defaults: { platform: 'strapi', collections: { article: 'articles', page: 'pages' } },
    fields: [
      { key: 'platform', label: 'Produit', kind: 'select', default: 'strapi', required: true, options: [{ value: 'strapi', label: 'Strapi 5' }, { value: 'directus', label: 'Directus' }, { value: 'contentful', label: 'Contentful' }] },
      { key: 'spaceId', label: 'Identifiant de l’espace Contentful', kind: 'text', required: true, showIf: { key: 'platform', values: ['contentful'] } },
      { key: 'environment', label: 'Environnement Contentful', kind: 'text', default: 'master', showIf: { key: 'platform', values: ['contentful'] } },
      { key: 'locale', label: 'Langue des champs Contentful', kind: 'text', default: 'fr', showIf: { key: 'platform', values: ['contentful'] } },
      { key: 'collections.article', label: 'Collection des actualités', kind: 'text', default: 'articles', help: 'Strapi : nom pluriel de l’API. Directus : nom de la collection. Contentful : identifiant du type de contenu.' },
      { key: 'collections.page', label: 'Collection des pages', kind: 'text', default: 'pages' },
      { key: 'collections.event', label: 'Collection des événements (facultatif)', kind: 'text' },
      { key: 'categoryCollection', label: 'Collection des catégories (facultatif)', kind: 'text', help: 'Avec des champs « name » et « slug ».' },
      { key: 'tagCollection', label: 'Collection des tags (facultatif)', kind: 'text' },
      { key: 'junctionKeys.categories', label: 'Clé de jonction des catégories', kind: 'text', placeholder: 'ex. categories_id', showIf: { key: 'platform', values: ['directus'] } },
      { key: 'junctionKeys.tags', label: 'Clé de jonction des tags', kind: 'text', placeholder: 'ex. tags_id', showIf: { key: 'platform', values: ['directus'] } },
      { key: 'fields', label: 'Noms des champs (si différents)', kind: 'json', help: 'Ex. { "html": "corps", "seoDescription": "meta_description" }. Champs : title, slug, html, blocks, excerpt, cover, seoTitle, seoDescription, categories, tags, startAt, endAt, location, status, updatedAt. Valeur vide = champ non envoyé.' },
      { key: 'previewUrlTemplate', label: 'Adresse d’aperçu (facultatif)', kind: 'text', placeholder: 'https://www.exemple.fr/api/preview?slug={slug}&id={id}' }
    ]
  },
  {
    kind: 'shopify',
    label: 'Shopify',
    family: 'commerce',
    availability: 'disponible',
    description: 'Articles de blog et pages d’une boutique Shopify (API Admin GraphQL). Brouillons et programmation gérés par la boutique.',
    urlLabel: 'Adresse de la boutique',
    urlPlaceholder: 'https://ma-boutique.myshopify.com',
    secret: {
      label: 'Jeton d’accès API Admin (shpat_…) ou secret client',
      help: 'Selon le mode choisi : le jeton d’une application personnalisée existante, ou le « secret client » d’une application du Dev Dashboard.'
    },
    outputs: ['html'],
    defaults: { authMode: 'clientCredentials' },
    fields: [
      {
        key: 'authMode', label: 'Type d’accès', kind: 'select', default: 'clientCredentials', required: true,
        options: [
          { value: 'clientCredentials', label: 'Application du Dev Dashboard (ID client + secret client)' },
          { value: 'token', label: 'Application personnalisée existante (jeton d’accès shpat_…)' }
        ],
        help: 'Shopify ne permet plus de créer d’application personnalisée dans l’admin de la boutique : les nouvelles se créent dans le Dev Dashboard.'
      },
      { key: 'clientId', label: 'ID client de l’application', kind: 'text', required: true, showIf: { key: 'authMode', values: ['clientCredentials'] } },
      { key: 'blogId', label: 'Blog des actualités (identifiant gid://shopify/Blog/…)', kind: 'text', placeholder: 'Vide = premier blog de la boutique' },
      { key: 'authorName', label: 'Auteur affiché sur les articles', kind: 'text', placeholder: 'Rédaction' },
      { key: 'publicUrl', label: 'Domaine public de la boutique (pour les liens)', kind: 'text', placeholder: 'https://www.boutique.fr' }
    ],
    howTo:
      'Dev Dashboard (dev.shopify.com) › Créer une application › version avec les droits read_content, write_content, read_files, write_files › installer sur la boutique › Paramètres : ID client et secret client. La boutique doit appartenir à la même organisation que l’application. Les événements ne sont pas publiables sur Shopify.'
  },
  {
    kind: 'wix',
    label: 'Wix',
    family: 'constructeur',
    availability: 'disponible',
    description: 'Articles du blog d’un site Wix (Wix Blog). Wix n’ouvre pas ses pages statiques à l’écriture par API : pages et événements ne sont pas publiables.',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Clé d’API Wix', help: 'Gestionnaire de clés API du compte Wix, avec les autorisations « Wix Blog » et « Wix Media ».' },
    outputs: ['html'],
    fields: [
      { key: 'siteId', label: 'Identifiant du site Wix', kind: 'text', required: true, help: 'Dans l’URL du tableau de bord : manage.wix.com/dashboard/<identifiant>/…' },
      { key: 'memberId', label: 'Identifiant du membre auteur', kind: 'text', required: true, help: 'Membre du site qui signe les articles : l’API Blog l’exige. Visible dans Contacts › fiche du membre, ou fourni par votre prestataire Wix.' }
    ],
    howTo: 'Créez la clé dans « Clés API » du compte Wix (account settings › API keys). Le texte est converti au format Ricos de Wix : mise en forme simple (titres, listes, liens, images) conservée.'
  },
  {
    kind: 'webflow',
    label: 'Webflow',
    family: 'constructeur',
    availability: 'disponible',
    description: 'Éléments des collections CMS d’un site Webflow (Data API v2) : une collection par type de contenu.',
    urlLabel: 'Adresse publique du site',
    urlPlaceholder: 'https://www.exemple.fr',
    secret: { label: 'Jeton d’API du site Webflow', help: 'Réglages du site › Apps & integrations › API access, droits CMS, Assets et Sites en lecture et écriture.' },
    outputs: ['html'],
    defaults: { collections: { article: { urlPrefix: 'blog', fields: { body: 'post-body', excerpt: 'post-summary', cover: 'main-image' } } } },
    fields: [
      { key: 'siteId', label: 'Identifiant du site Webflow', kind: 'text', required: true },
      { key: 'collections.article.id', label: 'Collection des actualités (identifiant)', kind: 'text' },
      { key: 'collections.article.urlPrefix', label: 'Chemin des actualités sur le site', kind: 'text', placeholder: 'blog' },
      { key: 'collections.article.fields.body', label: 'Actualités : champ du texte (texte enrichi)', kind: 'text', default: 'post-body' },
      { key: 'collections.article.fields.excerpt', label: 'Actualités : champ du chapô', kind: 'text', default: 'post-summary' },
      { key: 'collections.article.fields.cover', label: 'Actualités : champ de l’image de une', kind: 'text', default: 'main-image' },
      { key: 'collections.article.fields.categories', label: 'Actualités : champ des catégories', kind: 'text' },
      { key: 'collections.article.fields.tags', label: 'Actualités : champ des tags', kind: 'text' },
      { key: 'collections.article.fields.publishedOn', label: 'Actualités : champ de la date de publication', kind: 'text' },
      { key: 'collections.article.fields.seoTitle', label: 'Actualités : champ du titre SEO', kind: 'text' },
      { key: 'collections.article.fields.seoDescription', label: 'Actualités : champ de la description SEO', kind: 'text' },
      { key: 'categoriesCollectionId', label: 'Collection des catégories (champ « référence multiple »)', kind: 'text', help: 'Vide : les catégories sont envoyées en texte, séparées par des virgules.' },
      { key: 'tagsCollectionId', label: 'Collection des tags (champ « référence multiple »)', kind: 'text' },
      { key: 'collections.page.id', label: 'Collection des pages (identifiant, facultatif)', kind: 'text' },
      { key: 'collections.page.urlPrefix', label: 'Chemin des pages sur le site', kind: 'text' },
      { key: 'collections.page.fields.body', label: 'Pages : champ du texte', kind: 'text' },
      { key: 'collections.event.id', label: 'Collection des événements (identifiant, facultatif)', kind: 'text' },
      { key: 'collections.event.urlPrefix', label: 'Chemin des événements sur le site', kind: 'text' },
      { key: 'collections.event.fields.body', label: 'Événements : champ du texte', kind: 'text' },
      { key: 'collections.event.fields.startAt', label: 'Événements : champ du début (date)', kind: 'text' },
      { key: 'collections.event.fields.endAt', label: 'Événements : champ de la fin (date)', kind: 'text' },
      { key: 'collections.event.fields.location', label: 'Événements : champ du lieu', kind: 'text' },
      { key: 'collections.event.fields.registrationUrl', label: 'Événements : champ du lien d’inscription', kind: 'text' }
    ],
    howTo:
      'Les identifiants des collections figurent dans le Designer (CMS › réglages de la collection) ; les noms de champs sont leurs « slugs » (ex. post-body). Webflow ne programme pas les publications par API : l’éditeur publie lui-même à l’heure prévue.'
  },
  {
    kind: 'squarespace',
    label: 'Squarespace',
    family: 'constructeur',
    availability: 'indisponible',
    description:
      'Squarespace ne propose pas d’API pour créer ou modifier des pages ou des articles de blog (vérifié en décembre 2026 : ses API publiques couvrent le commerce et la revente). Aucun connecteur n’est donc possible : les contenus se saisissent dans Squarespace.',
    urlLabel: 'Adresse du site',
    urlPlaceholder: 'https://www.exemple.fr',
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
