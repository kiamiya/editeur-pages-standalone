# État d'avancement

Mis à jour le 22 décembre 2026.

## Fait : V1 du lot 1 (PR #1, branche `feat/v1-lot1`)

Les 9 besoins de priorité forte (B01, B02, B03, B04, B06, B08, B09, B11, B15) : voir `docs/besoins-client.md` et le README.

- Éditeur par blocs, texte riche limité à la charte, annuler / rétablir, enregistrement automatique, 10 versions.
- Médiathèque : glisser-déposer, formats imposés recadrés au point focal, remplacement de fichier.
- Connecteurs WordPress, REST générique, export statique (dossier + SFTP) ; ordre de publication médias → taxonomies → contenu ; déduplication des médias ; détection des conflits.
- Aperçu : gabarit capturé du site, thème générique, aperçu réel sur le site ; ordinateur / tablette / mobile ; export HTML et PDF.
- Calendrier éditorial, agenda public avec .ics, programmation déléguée ou locale.
- Reprise du site existant avec autorisation, robots.txt, une page par seconde.
- 43 tests Vitest ; `npm run typecheck` et `npm run build` passent.

**Pas encore vérifié** : lancement réel de l'application sous Windows (`npm run dev`).

## Fait : CI Windows et mises à jour automatiques (PR #2, fusionnée)

- GitHub Actions (`.github/workflows/build-windows.yml`) : tests, typage et installeur Windows à chaque push sur `main` et chaque PR ; un tag `v*` crée une release brouillon que Kia publie pour la diffuser.
- `src/main/updater.ts` (electron-updater) : vérification au démarrage puis toutes les 6 heures, proposition de redémarrer.

## Fait : panneau « Outils connectés » (PR #3, fusionnée)

- **Panneau de configuration** (`src/renderer/src/views/Tools.tsx`, menu « Configuration › Outils connectés ») : l’utilisateur y branche et configure tous ses outils. Liste des outils branchés (adresse, identifiant enregistré ou non, dernier test, « Publie ici »), catalogue par famille (CMS, headless, boutiques, créateurs de sites, API, fichiers), formulaire construit depuis la description de l’outil, test de connexion sans enregistrer d’abord, retrait de l’outil.
- **Catalogue** (`src/shared/catalog.ts`) : WordPress, API REST, export statique (dossier et SFTP) disponibles ; Joomla, Drupal, CMS headless (lot 2), Shopify, Wix, Webflow, Squarespace (lot 3) déjà configurables avec leurs identifiants, publication refusée avec un message clair tant que le connecteur n’est pas livré. Un nouveau connecteur s’ajoute en complétant son entrée et un `case` dans `createConnector`.
- **Identifiants** : coffre DPAPI du poste uniquement, sous la clé `site:<id>` ; on peut l’enregistrer ou l’effacer depuis le formulaire, et retirer un outil efface son identifiant.
- **Autorisation de lecture du site** (vérifiée et corrigée) : l’application demandait l’autorisation à chaque analyse, sauf case « se souvenir ». Elle la demande désormais la première fois que l’utilisateur demande de lire un site (reprise de l’existant, gabarit d’aperçu, et aussi récupération de contenus depuis le site, qui n’était pas couverte), puis la retient pour ce site ; un refus n’est pas retenu. Liste des sites autorisés et retrait dans le panneau.
- **Agenda sur WordPress** : au choix dans le panneau, The Events Calendar (API native) ou toute autre extension dont le type est exposé à l’API (Events Manager, Modern Events Calendar, ACF…), avec la correspondance de ses champs de date, lieu, journée entière et inscription, et le format des dates. Publication, récupération, mise à jour, dépublication. L’ancien réglage « Base REST des événements » est repris.
- Vérifié dans le cloud (Linux) : 57 tests, typage et build passent. **Pas encore vérifié** : l’écran sous Windows, et The Events Calendar sur un site réel.

## Fait : connecteurs Joomla, Drupal, CMS headless et dépôt Git (PR #4, fusionnée)

- **Joomla 4 et 5** (`joomla.ts`) : API Web, jeton d'API ; articles, catégories, tags, images (`/media/files`) ; pages = articles d'une catégorie dédiée ; brouillons partagés et programmation par `publish_up` ; suppression vers la corbeille.
- **Drupal 10 et 11** (`drupal.ts`) : JSON:API du cœur, Basic ou jeton OAuth ; nœuds par type, alias d'URL, taxonomies, images envoyées dans le champ image ; événements si un type et ses champs date sont indiqués. Pas de programmation côté site (module scheduler absent du cœur) : programmation locale.
- **CMS headless** (`headless.ts`) : Strapi 5, Directus et Contentful (API de gestion) ; collections et noms de champs paramétrables ; envoi en HTML ou en blocs JSON ; médias dans le stockage du CMS.
- **Dépôt Git de l'export statique** (`git.ts`) : le dossier de génération devient un dépôt ; récupération des publications des autres postes, un commit par publication, envoi sur la branche choisie. Utilise Git for Windows et son gestionnaire d'identifiants : aucun jeton Git dans l'éditeur.
- Champs de configuration décrits dans le catalogue du panneau ; ces outils passent « disponibles ».
- Tests : faux serveurs pour chaque API, vrai Git avec un dépôt distant local pour l'export.

**À vérifier sur de vrais sites** : point d'accès médias de Joomla, paramètre `status` de l'API REST de Strapi 5 ; Strapi ne permet pas de dépublier par l'API REST (message explicite).

## Fait : lot 3, connecteurs Shopify, Wix et Webflow (PR #5, fusionnée)

API vérifiées dans la documentation des éditeurs le 17/12/2026 : la question « API Wix et Squarespace » est close (Wix : blog seulement ; Squarespace : aucune API de publication).

- **Shopify** (`src/main/connectors/shopify.ts`) : articles de blog et pages par l'Admin API **GraphQL** (version 2026-10 ; l'API REST est « héritée »). Deux accès : application du Dev Dashboard (ID client en réglage, secret client au coffre, jeton de 24 h obtenu automatiquement) ou jeton `shpat_…` d'une application personnalisée existante (Shopify n'en laisse plus créer dans l'admin). Brouillon, publication et programmation (`publishDate`) gérés par la boutique ; médias par envoi temporaire + `fileCreate` ; titre et description SEO par les métachamps `global`. Catégories et tags deviennent des tags Shopify. Pas d'événements.
- **Wix** (`src/main/connectors/wix.ts`) : articles du blog seulement (API Draft Posts v3). Wix n'ouvre pas ses pages statiques à l'écriture par API. Clé d'API + identifiant du site + identifiant du membre auteur (exigé par l'API). Le HTML est converti au format Ricos par l'API de Wix (10 000 caractères par appel : découpage entre blocs). Brouillon, publication, programmation, catégories, tags, image de une, SEO.
- **Webflow** (`src/main/connectors/webflow.ts`) : éléments des collections CMS (Data API v2), une collection par type (actualités, pages, événements) avec correspondance des champs ; image de une, catégories et tags en champs « référence multiple » ou en texte. Pas de programmation par l'API : l'éditeur publie lui-même à l'heure prévue.
- **Squarespace** : **pas de connecteur possible**. Ses API publiques couvrent le commerce (produits, commandes, stocks) et la revente de sites, rien pour les pages ou le blog. Marqué « Pas d'API de publication » dans le panneau.
- Formulaires du panneau « Outils connectés » complétés dans `src/shared/catalog.ts` ; 17 tests dans `tests/connectors-lot3.test.ts`.

**Pas encore vérifié** : publication réelle sur une boutique Shopify, un site Wix et un site Webflow de test (besoin d'accès). Le format exact des balises SEO envoyées à Wix (`seoData`) est à confirmer à ce moment-là.

## Fait : lot 2, formulaires, sections et page d’accueil (PR #6, fusionnée)

Détail et spécification HTML pour le site : `docs/lot2-formulaires-sections-accueil.md`.

- **B07 Formulaires** : écran « Formulaires » (champs texte, texte long, e-mail, téléphone, liste, cases à cocher ; pas de pièce jointe), bloc « Formulaire » à insérer dans tout contenu. Anti-robot invisible : champ piège et délai minimal de saisie. L’adresse destinataire n’est jamais écrite dans la page publiée ; elle part dans la sortie « blocs » et dans l’export `.json` de la définition. Aucune réponse reçue ni stockée par l’éditeur.
- **B05 Nouvelle section** : écran « Sections et menu » (création d’une rubrique avec ses sous-pages, arborescence, ordre et libellés du menu). Mise à jour du menu du site : WordPress (menu choisi dans l’écran, liens ajoutés à la main conservés), REST générique (réglage `menuRoute`), export statique (`menu.json` et `menu.html`). L’ordre part aussi avec chaque page (`menu_order` WordPress).
- **B10 Page d’accueil** : bouton « Page d’accueil » dans Pages. Zones fixes bandeau (images ou vidéos au format « bandeau », titre, texte, bouton), trois mises en avant, carrousel de photos et vidéos ; seuls médias et textes se modifient. WordPress : la page est désignée page d’accueil à la publication (si le compte en a le droit) ; export statique : `index.html` à la racine.
- Vérifié dans le cloud (Linux) : 57 tests (14 nouveaux), typage et build passent. Écrans non vérifiés sous Windows.

**Questions à poser au client (lot 2)** :

1. **Traitement des formulaires** : quelle adresse de traitement le site fournit-il (extension de formulaires WordPress, script maison) ? Comment ce traitement connaît-il l’adresse destinataire (définition `.json` remise une fois, ou sortie « blocs ») ?
2. **Menu WordPress** : le compte de publication a-t-il le droit de modifier les menus et la page d’accueil (rôle administrateur ou « gérer les options ») ?
3. **Page d’accueil** : les trois zones retenues (bandeau, trois mises en avant, carrousel) correspondent-elles à la future maquette ? Sinon, fournir la liste des zones (hypothèse H3).

## Fait : lot 2, partage social (B12) et filtres des actualités (B13) (PR #7, fusionnée)

- **B12, bloc « Partage »** : liens LinkedIn, Facebook, X et e-mail, au choix par bloc, avec un libellé modifiable. Simples liens, sans script ni bouton tiers : aucun cookie avant le clic, rien n'est publié sur les comptes du client.
- À la première publication, l'adresse publique n'est connue qu'après l'envoi : l'éditeur renvoie alors le contenu une fois pour compléter les liens. Sans adresse (aperçu hors site), le bloc reste masqué et le script des blocs le complète avec l'adresse de la page.
- Export statique : balises `canonical`, `og:url`, `og:type` et `twitter:card` ajoutées aux balises Open Graph existantes.
- **B13, filtres** : la date de publication et les noms et slugs des catégories et tags sont envoyés au CMS. REST générique : nouveaux champs `date`, `categoryNames`, `categorySlugs`, `tagNames`, `tagSlugs`, listés dans l'aide du panneau de configuration.
- Export statique : page `actualites/index.html` régénérée à chaque publication ou dépublication d'une actualité, avec filtres par catégorie et par mois, lisible sans script ; filtres repris dans l'adresse (`?categorie=…&periode=AAAA-MM`) pour partager une vue filtrée ; index `actualites/index.json` réutilisable (page d'accueil, autre site).
- Vérifié dans le cloud (Linux) : 53 tests (10 nouveaux), typage et build passent.

**Hypothèses** : périodes calculées à l'heure de Paris ; en multilingue, la page « Actualités » ne liste que la langue par défaut ; WordPress affiche ses propres archives par catégorie et par date (rien à générer).

## Fait : assistant IA, serveur MCP (demande de Kia du 21/12)

Détail : `docs/assistant-ia-mcp.md`.

- Écran « Configuration › Assistant IA (MCP) » : activation (désactivé par défaut), port, jeton, blocs de configuration à copier pour Claude Desktop, Claude Code, Cursor et VS Code.
- 14 outils : lire le projet et les contenus, créer et modifier actualités, pages et événements, catégories et tags, textes alternatifs des médias, vérifier avant publication, HTML produit, publier **après accord de l’utilisateur dans l’éditeur**.
- Serveur local `127.0.0.1` avec jeton ; passerelle stdio pour Claude Desktop lancée par l’exécutable de l’éditeur. SDK MCP officiel v2 : révision 2026-07-28 et clients 2025.
- Vérifié dans le cloud (Linux) : 10 tests nouveaux (vrai client MCP en HTTP et par la passerelle), typage et build passent ; application lancée sous Xvfb, contenu créé par la passerelle et visible dans « Actualités ».

- 21/12 : bouton « Ajouter l’éditeur à Claude Desktop » (écrit dans `%APPDATA%\Claude\claude_desktop_config.json` en gardant les autres réglages) ; consignes corrigées, le menu « Réglages › Développeur » n’étant pas trouvable par Kia.

**Pas encore vérifié** : Claude Desktop sous Windows avec l’application installée.

## Fait : export de la dernière version en HTML (demande de Kia du 21/12)

- Les versions restent enregistrées en `.json` dans `versions/<id du contenu>/` (format nécessaire pour les restaurer).
- Bouton **Dernière version en HTML**, à côté de « Enregistrer une version » : enregistre la dernière version de l’historique en page autonome pour relecture. Kia ne veut que la dernière version, pas un export de toutes (21/12).
- La page est rendue comme l’export HTML de l’aperçu : gabarit du site (sinon thème générique), images intégrées pour l’envoi par e-mail, avec un bandeau en tête « Copie de relecture · Version du … · libellé · publiée ». Nom proposé : `<adresse>_version-AAAA-MM-JJ_HHhMM.html`.
- Code : `src/shared/versionExport.ts`, IPC `contents:exportVersionHtml` ; tests `tests/versions-html.test.ts`.
- **Pas encore vérifié** : l’écran sous Windows.

## Fait : proposition des mises à jour dans l’éditeur (demande de Kia du 21/12)

Détail et procédure de publication : `docs/mises-a-jour.md`.

- Avant : la nouvelle version se téléchargeait seule, puis l’éditeur proposait de redémarrer.
- Maintenant : quand une release plus récente est publiée sur GitHub, l’éditeur **propose** de remplacer la version actuelle (numéros, nouveautés de la release) : installer, plus tard, ou ignorer cette version. Rien n’est téléchargé sans accord ; après téléchargement, redémarrer maintenant ou à la fermeture.
- Écran « Configuration › Mises à jour » : version installée, recherche à la demande, installation, vérification automatique désactivable ; pastille dans le menu quand une version est disponible.
- CI : un tag `v*` qui ne correspond pas à la version de `package.json` est refusé.
- CI (22/12) : une release publiée à la main pendant la compilation reçoit quand même ses fichiers ; auparavant elle restait vide (cas de la v0.1.2). Les versions en « Pre-release » ne sont pas proposées par l’éditeur.
- Vérifié dans le cloud (Linux) : 6 tests nouveaux (faux electron-updater), typage et build.

**Pas encore vérifié** : une vraie mise à jour sous Windows. Tag `v0.1.0` poussé le 21/12 (installeur en brouillon, à publier puis installer) ; version passée à `0.1.1` (avec le bouton Claude Desktop, PR #10) pour essayer la proposition de mise à jour. `v0.1.1` publiée le 21/12 ; version passée à `0.1.2` le 22/12 (changement et création de projet, PR #15).

## Fait : changer de projet ou en créer un, projet ouvert (demande de Kia du 22/12)

- Menu de gauche, en haut, groupe « Projet » : **Ouvrir un autre projet…** et **Nouveau projet…** (choix d’un dossier vide, qui donne son nom au projet). Auparavant, la création n’était proposée qu’au premier lancement.
- Corrigé : après « Ouvrir un autre projet… », l’écran gardait le nom, les réglages et les contenus du projet précédent, et enregistrer les réglages pouvait les écrire dans le nouveau projet.
- La saisie en cours dans un contenu est enregistrée avant le changement ; pour un formulaire ou des réglages non enregistrés, l’éditeur demande confirmation. Changement refusé pendant une publication ou un import.
- Les erreurs (dossier déjà utilisé, dossier sans projet) s’affichent en clair ; le projet actuel reste ouvert.

**Pas encore vérifié** : l’écran sous Windows.

## Fait : Google Analytics, statistiques et balise de suivi (demandes du 22/12, version 0.1.3)

Détail et marche à suivre : `docs/google-analytics.md`.

- « Outils connectés » : encadré Google Analytics (ID de propriété dans le projet, clé d'un compte de service dans le coffre du poste, test de connexion).
- Écran « Statistiques » : visiteurs, visites, pages vues, durée moyenne, courbe par jour, pages les plus vues reliées aux contenus de l'éditeur, provenance, appareils ; 7, 28 ou 90 jours comparés à la période précédente.
- « Balise de suivi » : lire les balises présentes sur le site ; installer la balise (automatique en export statique, extension `.zip` pour WordPress, code à coller ailleurs), avec bandeau de consentement ou celui du site.
- Vérifié dans le cloud (Linux) : 15 tests nouveaux, typage, build, parcours dans l'application lancée avec des réponses Google simulées ; bandeau essayé dans un vrai navigateur (refus, accord, retrait) ; code PHP de l'extension exécuté hors WordPress.

**Pas encore vérifié** : lecture d'une vraie propriété, extension sur un vrai WordPress, écrans sous Windows.

La création d'une clé de compte de service est permise par l'organisation (Kia, 22/12).

**Questions à poser au client** :

1. Le site est-il déjà mesuré par Google Analytics 4 ? Si oui, quel est l'ID de propriété et qui l'administre ?
2. Le site a-t-il déjà un bandeau cookies ? Si oui, est-il compatible avec le mode Consentement de Google ? Sinon, quelle page de confidentialité citer ?

## Questions ouvertes

Les questions à poser au client sur le lot 2 (traitement des formulaires, droits du compte WordPress sur les menus et la page d’accueil, zones de la page d’accueil) sont listées dans la section formulaires ci-dessus. La question « API Wix et Squarespace » est close (voir lot 3).

## Points tranchés le 17/12

- Extension d’agenda WordPress : pas d’extension imposée, approche configurable (voir ci-dessus).
- Reprise du site : l’autorisation se demande à l’utilisateur dans l’application, la première fois qu’il demande de lire son site.
- Configuration : un panneau où l’utilisateur branche et configure tous ses outils.

## À trancher à la release client

- **Certificat de signature de code** pour l’installeur Windows (sans lui, Windows affiche un avertissement à l’installation). Kia : la question se posera au moment de la release client, pas avant.

## Hypothèses retenues en attendant (voir README)

Coffre des identifiants par DPAPI (`safeStorage`) ; champs SEO non envoyés à WordPress ; script des blocs (`RUNTIME_JS`) à charger par le site ; formats de The Events Calendar à vérifier sur un site réel.

## Prochaines étapes

1. Kia teste sous Windows l’installeur de la CI (`main`) : panneau « Outils connectés », formulaires, sections, page d’accueil, partage et filtres, et l’assistant IA avec Claude Desktop.
2. Premier tag `v0.1.0` pour une release (avec l’accord de Kia), puis une version `0.1.1` pour essayer la mise à jour sous Windows.
3. Essais de publication réels sur des sites de test : The Events Calendar, Joomla, Strapi 5, Shopify, Wix, Webflow (accès à obtenir).
4. Réponses du client aux questions du lot 2.
