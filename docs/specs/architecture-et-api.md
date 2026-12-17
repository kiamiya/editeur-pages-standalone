# Éditeur standalone : architecture et contrat d’API de publication (v2)

Dec 17, 2026 · @Kia

## Principes retenus

L’éditeur devient une application de bureau installée sur le poste de chaque utilisateur, sans serveur central. Il publie vers n’importe quel site grâce à des connecteurs que l’utilisateur choisit : WordPress, Drupal, Joomla, CMS headless, ou un simple export HTML.

Ces principes découlent des réponses au [questionnaire de cadrage](https://claude.ai/artifact/JbTisVZhyBoDr1vuQyeBf4) du 17 décembre 2026 :

| Décision | Conséquence sur l’architecture |
| --- | --- |
| Éditeur générique, quel que soit le site cible | Aucune API propre au site : la publication passe par un connecteur interchangeable |
| S’appuyer sur les modèles les plus utilisés du marché | Connecteurs prioritaires : WordPress, Drupal, Joomla, CMS headless, export statique (voir plus bas) |
| Le client choisit le format envoyé (HTML ou blocs) | Chaque connecteur propose les deux sorties ; le choix se fait par site |
| Rendu fidèle | L’aperçu utilise le gabarit réel du site, capturé ou chargé en direct |
| Standalone sur la machine de chaque utilisateur | Application de bureau ; données dans un dossier de projet local |
| Chaque utilisateur peut tout faire | Pas de rôles ni de circuit de validation dans l’éditeur ; les droits sont ceux du compte utilisé sur le site cible |
| Reprise du site existant, si le client l’autorise | Module d’analyse du site qui importe pages et images |
| Brouillons enregistrés et partageables, 10 dernières versions | Versions locales ; partage par fichier de projet ou par brouillon envoyé sur le site |
| Agenda public et calendrier éditorial | Type de contenu `Event` + vue calendrier des publications dans l’éditeur |
| Hébergement et réponses aux formulaires hors projet | L’éditeur ne stocke ni médias publiés ni réponses : le site cible s’en charge |
| Multilingue au choix de l’utilisateur | Langues déclarées par projet ; une page peut avoir plusieurs traductions liées |

## Architecture

L’éditeur est une application de bureau complète sur chaque poste : interface, aperçu, données et connecteurs y tournent sans aucun serveur à nous. Le seul serveur en jeu est celui du site cible, déjà hébergé par ailleurs.

*Diagram: Chaque poste publie directement vers le site, par le connecteur choisi (architecture · poste utilisateur, connecteurs, site cible)*

L’utilisateur rédige dans l’interface ; ses contenus vivent dans le dossier de projet, ses accès dans le trousseau du système. À la publication, le connecteur choisi pour ce site envoie médias et contenus par l’API de la plateforme. Plusieurs utilisateurs publient ainsi vers le même site, chacun depuis son poste ; le connecteur détecte les modifications faites entre-temps.

**Briques proposées** (choix interne, à confirmer lors du prototype) :

- **Application** : Tauri (interface web dans une coquille native légère, installeur de quelques dizaines de Mo) ou Electron (plus répandu, plus lourd). Windows 10 et 11 uniquement ; installeur signé que l’utilisateur lance lui-même.
- **Interface d’édition** : React avec un éditeur de blocs open source (Tiptap ou Lexical) pour le texte riche.
- **Données** : fichiers JSON dans le dossier de projet, index SQLite local pour la recherche et le calendrier éditorial.
- **Connecteurs** : modules TypeScript qui respectent une interface commune ; on en ajoute un sans modifier l’éditeur.
- **Mises à jour** : mise à jour automatique de l’application, signée.

## Connecteurs de publication

WordPress seul représente 57,2 % des sites qui utilisent un CMS connu ; avec un connecteur WordPress, un connecteur générique REST et un export statique, la v1 couvre la grande majorité des cas. Parts de marché [W3Techs](https://w3techs.com/technologies/overview/content_management), relevé du 16 décembre 2026.

| Plateforme | Part des sites à CMS | API d’écriture | Lot proposé |
| --- | --- | --- | --- |
| WordPress | 57,2 % | REST API intégrée (`/wp-json/wp/v2/`) : pages, articles, médias, catégories, tags ; mots de passe d’application | Lot 1 |
| Site sur mesure ou framework (Next.js, Nuxt…) | non mesuré | Connecteur générique REST/JSON, champs et URL paramétrables | Lot 1 |
| Site statique ou hébergement simple | non mesuré | Export de fichiers HTML + images, dépôt par SFTP ou Git | Lot 1 |
| Shopify | 8,5 % | Admin API : pages et articles de blog | Lot 3 |
| Wix | 6,2 % | API REST (blog, collections de données), à vérifier | Lot 3 |
| Squarespace | 3,6 % | Pas d’API publique d’écriture de pages connue, à vérifier | Non prévu |
| Joomla | 1,5 % | Web Services API (Joomla 4 et plus) : articles, catégories, jeton | Lot 2 |
| Webflow | 1,2 % | Data API : éléments des collections CMS | Lot 3 |
| Drupal | 0,9 % | JSON:API, module du cœur | Lot 2 |
| CMS headless (Strapi, Contentful, Directus) | non mesuré | REST ou GraphQL, modèle de contenu libre | Lot 2 |

Le connecteur générique est la clé de l’approche « générique » : il permet de publier vers un site développé sur mesure sans écrire de code, en déclarant l’URL de l’API, l’authentification et la correspondance des champs. 34,2 % des sites n’utilisent aucun CMS repéré par W3Techs ; c’est ce connecteur ou l’export statique qui les couvre.

## Modèle de données

Tout le travail d’un utilisateur tient dans un dossier de projet local, lisible et sauvegardable : un fichier par contenu au format JSON, plus les médias. Ce format est aussi le format d’échange entre l’éditeur et les connecteurs.

### Dossier de projet

```
mon-site.editeur/
  projet.json          site cible, connecteur choisi, langues, formats de médias, charte
  contenus/            un fichier JSON par page, article ou événement
  medias/              originaux importés, avec leurs métadonnées
  versions/            10 dernières versions de chaque contenu
  gabarit/             gabarit capturé du site pour l'aperçu (CSS, polices, en-tête, pied de page)
```

Les secrets (clés d’API, mots de passe d’application) ne sont jamais dans ce dossier : ils restent dans le trousseau du système (Gestionnaire d’identifiants Windows). On peut donc envoyer le dossier à un collègue sans lui donner ses accès.

### Contenus

| Objet | Champs principaux |
| --- | --- |
| `Page` | `id`, `slug`, `title`, `parentId`, `locale`, `translations{}`, `blocks[]`, `seo`, `status`, `publishAt`, `remote` |
| `Article` | idem + `excerpt`, `coverMediaId`, `categoryIds[]`, `tagIds[]` |
| `Event` | `title`, `startAt`, `endAt`, `allDay`, `location`, `description` (blocs), `categoryIds[]`, `registrationFormId` |
| `Category`, `Tag` | `id`, `slug`, `name`, `parentId` (catégories) |
| `Form` | `id`, `name`, `fields[]`, `recipientEmail`, `successMessage` |
| `Media` | `id`, `kind`, `file`, `alt`, `caption`, `credit`, `focalPoint`, `remote` |

Le champ `remote` garde le lien avec le site cible : identifiant distant, URL publique, date et empreinte de la dernière publication. C’est lui qui permet de savoir si un contenu local a changé depuis sa publication, ou si le site a été modifié de son côté.

`status` prend quatre valeurs : `draft`, `scheduled`, `published`, `archived`. Il n’y a plus d’état « en relecture », puisque chaque utilisateur peut tout faire.

### Blocs

Le catalogue compte 16 types de blocs : `section`, `richtext`, `heading`, `image`, `gallery`, `carousel`, `video`, `embed` (YouTube, Vimeo), `icon`, `file`, `form`, `calendar`, `articleList`, `share`, `cta`, plus `quote` (citation). Chaque bloc est un objet `{type, id, props, children}`.

Chaque type de bloc sait se transformer en HTML sémantique. Le connecteur envoie donc soit les blocs JSON (si le site sait les afficher), soit le HTML obtenu, selon le choix fait pour le site.

### Versions

À chaque enregistrement, l’éditeur garde une copie dans `versions/` ; au-delà de 10, la plus ancienne est supprimée. Une version publiée est marquée et peut être restaurée en un clic.

## Contrat d’un connecteur

Un connecteur est un module qui traduit le modèle de l’éditeur vers une plateforme. Tous respectent la même interface, ce qui permet d’en ajouter un sans toucher à l’éditeur.

| Opération | Rôle | Exemple WordPress |
| --- | --- | --- |
| `describe()` | Capacités : types de contenus, taxonomies, brouillons distants, programmation, formats de sortie (HTML, blocs) | Pages, articles, catégories, tags ; programmation oui |
| `connect(config, secret)` | Tester l’accès et renvoyer le compte utilisé | `GET /wp-json/wp/v2/users/me` avec mot de passe d’application |
| `listRemote(type)` | Lister les contenus existants sur le site | `GET /wp/v2/pages?per_page=100` |
| `pull(type, id)` | Importer un contenu distant dans l’éditeur | HTML de `content.rendered` découpé en blocs |
| `uploadMedia(file, meta)` | Envoyer un média, renvoyer son URL publique | `POST /wp/v2/media` |
| `upsertTaxonomy(term)` | Créer ou retrouver une catégorie ou un tag | `POST /wp/v2/categories` |
| `push(content, {status, publishAt})` | Créer ou mettre à jour un contenu, en brouillon, publié ou programmé | `POST /wp/v2/posts/{id}` avec `status: future` et `date` |
| `previewUrl(content)` | URL d’aperçu côté site, si la plateforme en fournit | Lien d’aperçu du brouillon |
| `unpublish(id)`, `delete(id)` | Retirer ou supprimer | `status: draft`, `DELETE` |

**Ordre d’une publication** : le connecteur envoie d’abord les médias manquants, puis les catégories et tags, remplace les références locales par les URL et identifiants distants, et envoie enfin le contenu. En cas d’erreur, rien n’est marqué comme publié et l’utilisateur voit l’étape en cause.

**Conflits** : avant d’écraser un contenu, le connecteur compare la date de modification distante à celle enregistrée dans `remote`. Si le site a changé entre-temps (un collègue a publié depuis son poste), l’éditeur affiche les deux versions et demande laquelle garder. Faute de serveur propre à l’éditeur, c’est le CMS du site qui sert de référence commune entre utilisateurs, pour les contenus publiés comme pour les brouillons.

**Connecteur générique REST** : l’utilisateur déclare l’URL de base, le type d’authentification (jeton Bearer, clé d’API en en-tête, Basic), les chemins par opération et la correspondance des champs (ex. `title` → `nom`, `blocks` → `html`). Ce paramétrage s’enregistre dans `projet.json` et peut être partagé.

**Authentification** : chaque utilisateur se connecte au site cible avec son propre compte ; les droits de publication sont donc ceux que le site lui accorde. L’éditeur n’a pas de comptes à lui.

## Médias

L’éditeur prépare les médias sur le poste, puis le connecteur les dépose là où le site les héberge : médiathèque WordPress ou Drupal, stockage du CMS headless, ou dossier `images/` de l’export statique. L’éditeur n’héberge rien en ligne.

- **Médiathèque locale** : dossiers, recherche, remplacement d’un fichier en gardant ses références dans les contenus.
- **Formats imposés** : l’utilisateur définit dans `projet.json` des formats nommés (ex. `logo` 200×200 contenu entier, `vignette` 400×300 recadré, `bandeau` 1920×640 recadré). L’éditeur recadre et compresse sur le poste avant l’envoi, en suivant le point focal choisi. Tous les logos ont donc la même taille, quel que soit le site cible.
- **Limites** : 20 Mo par fichier ; images jpg, png, webp, svg, gif ; documents pdf et bureautique proposés en téléchargement.
- **Vidéos** : intégrées depuis YouTube ou Vimeo par le bloc `embed`, qui affiche une vignette et ne charge la vidéo qu'au clic : aucun cookie tiers n'est déposé avant, avec ou sans outil de consentement sur le site.
- **Accessibilité** : texte alternatif obligatoire pour publier une image.
- **Déduplication** : une empreinte de chaque fichier est gardée dans `remote`, pour ne pas renvoyer une image déjà présente sur le site.

## Prévisualisation fidèle

L’aperçu affiche le contenu dans le vrai habillage du site, hors ligne, grâce à un gabarit capturé une fois sur le site cible. Quand la plateforme le permet, un second niveau montre la page réellement rendue par le site.

**Niveau 1 : gabarit capturé (toujours disponible)**

1. L’utilisateur indique une page modèle du site (ex. une actualité existante).
2. L’éditeur télécharge cette page avec ses feuilles de style, polices et scripts d’affichage, et repère la zone de contenu (sélecteur CSS proposé automatiquement, ajustable).
3. À chaque frappe, l’éditeur convertit les blocs en HTML et les injecte dans cette zone. En-tête, menu, pied de page et typographie sont ceux du site.
4. Bascule ordinateur, tablette, mobile ; on peut capturer un gabarit par type de contenu (page, article, événement).

Ce niveau fonctionne sans connexion et avant même que le site soit en ligne : il suffit d’une maquette HTML de la nouvelle charte.

**Niveau 2 : aperçu sur le site (selon la plateforme)**

L’éditeur envoie le contenu en brouillon distant, puis ouvre l’URL d’aperçu que fournit la plateforme (WordPress, Drupal, la plupart des CMS headless). Le rendu est alors exactement celui du site, y compris ses blocs dynamiques (listes d’actualités, calendrier). Ce même lien sert à faire relire un brouillon par quelqu’un qui n’a pas l’éditeur.

Le rendu reste fidèle à une condition : si le client choisit d’envoyer des blocs JSON, le site doit les afficher avec le même HTML que celui produit par l’éditeur. Nous fournirons pour cela la spécification HTML de chaque bloc.

## Reprise du site existant

Si le client l’autorise, l’éditeur peut analyser l’ancien site et en importer les pages et les images, pour ne pas tout ressaisir. La première fois que l’utilisateur demande de lire un site (reprise, gabarit d’aperçu, récupération de contenus), l’éditeur lui demande l’autorisation dans l’application, en nommant le site visé. L’accord est retenu pour ce site et peut être retiré dans « Outils connectés » ; un refus n’est pas retenu, la question est reposée à la demande suivante.

Deux voies, selon ce que l’ancien site permet :

- **Par l’API**, si l’ancien site tourne sur une plateforme couverte par un connecteur : `listRemote` puis `pull` récupèrent contenus, catégories et médias sans perte.
- **Par analyse des pages** dans les autres cas : l’éditeur part du plan du site (`sitemap.xml`) ou du listing d’URL déjà fourni dans le fichier Excel, télécharge chaque page, en extrait la zone de contenu et la convertit en blocs (titres, paragraphes, images, liens, vidéos intégrées). Les images sont copiées dans la médiathèque locale avec leur texte alternatif.

L’analyse respecte le fichier `robots.txt`, limite le rythme des requêtes (ex. une page par seconde) et garde pour chaque contenu importé l’URL d’origine, utile ensuite pour les redirections. Un rapport liste les pages importées, celles à vérifier à la main et les images manquantes.

## Formulaires, calendrier, programmation et partage

**Formulaires** : l’éditeur définit le formulaire (champs, adresse e-mail destinataire, message de confirmation, protection anti-robot invisible par champ piège et délai minimal de saisie) et le publie avec la page. L’éditeur ne reçoit, ne stocke ni n’exporte aucune réponse : l’envoi et le stockage restent au site : formulaire natif de la plateforme quand le connecteur sait en créer un (ex. extension de formulaires WordPress), sinon un `<form>` HTML qui poste vers l’adresse de traitement indiquée par le site. Pas de pièce jointe.

**Calendrier** : deux vues distinctes.

- **Agenda public** : contenus `Event`, publiés comme les autres ; le bloc `calendar` les affiche sur le site, avec filtre par catégorie et fichier .ics.
- **Calendrier éditorial** : vue mensuelle, dans l’éditeur seulement, des contenus en brouillon, programmés et publiés, construite à partir des dates du projet local et de `listRemote`.

**Programmation** : sans serveur, l’éditeur ne peut pas publier à 21 h s’il est fermé. La programmation est donc confiée à la plateforme quand elle la gère (WordPress publie seul un contenu au statut `future`). Pour le connecteur générique et l’export statique, la publication programmée n’a lieu que si l’éditeur est ouvert à l’heure dite ; l’interface le signale.

**Brouillons partagés entre postes** : le CMS du site cible est la référence commune. Un brouillon « partagé » est envoyé sur le site au statut brouillon ; chaque éditeur liste les brouillons distants (`listRemote`) et les récupère (`pull`) pour les reprendre. Le dossier de projet local n’est qu’une copie de travail : à l’ouverture d’un contenu, l’éditeur vérifie s’il existe une version plus récente sur le site. Un relecteur sans éditeur passe par l’URL d’aperçu du brouillon. Pour le connecteur générique et l’export statique, qui n’ont pas toujours de brouillons distants, le partage se fait par export du contenu en fichier `.json`.

**Partage social** : bloc `share` qui produit des liens de partage LinkedIn, Facebook, X et e-mail, et balises Open Graph renseignées depuis les champs SEO.
