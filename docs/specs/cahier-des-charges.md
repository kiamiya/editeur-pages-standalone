# Cahier des charges – Éditeur de pages standalone (V2)

Dec 17, 2026 · @Kia

## Contexte et objectifs

L’éditeur est une application de bureau générique, installée sur le poste de chaque utilisateur, qui permet de composer, prévisualiser avec un rendu fidèle, puis publier des pages et actualités sur un site existant via son API. Il est développé pour la refonte du site d’un client mais ne dépend d’aucune technologie de site en particulier.

Quatre principes guident cette V2, issus des réponses au questionnaire de cadrage du 17 décembre 2026 :

- **Générique** : l’éditeur se connecte aux CMS les plus utilisés du marché grâce à des connecteurs, et à tout autre site via une API REST configurable.
- **Standalone** : application installée sur le poste ; chaque utilisateur peut tout faire, sans rôles ni circuit de validation, et sans serveur à héberger par ce projet.
- **Rendu fidèle** : la prévisualisation reproduit l’apparence réelle du site cible.
- **Choix laissé à l’utilisateur** : format de publication (HTML ou blocs), langues, connecteur.

Les éléments marqués **\[Hypothèse\]** restent à valider ; les décisions déjà prises et les points ouverts sont regroupés en fin de document.

## Besoins du client et priorités

Le client a exprimé 15 besoins : 9 de priorité forte, 4 moyenne et 2 faible. Le lot 1 (MVP) couvre tous les besoins forts ; les besoins moyens et faibles forment le lot 2. **\[Hypothèse\]** Ce découpage en lots est une proposition, le fichier ne le précise pas.

| Réf. | Besoin (formulation client) | Priorité | Traité en section |
| --- | --- | --- | --- |
| B06 | Rédiger des articles | Forte | Types de contenus |
| B01 | Créer et éditer des catégories d’actualités | Forte | Types de contenus |
| B09 | Outil de mise en forme flexible (gras, taille de police, placement des images) | Forte | Fonctions d’édition |
| B15 | Widgets d’édition : texte, icône, galerie et carrousel photo/vidéo, vidéos YouTube | Forte | Bibliothèque de blocs |
| B02 | Intégrer des vidéos | Forte | Bibliothèque de blocs, Médias |
| B03 | Intégrer des photos | Forte | Bibliothèque de blocs, Médias |
| B11 | Définir les formats des multimédias pour uniformiser (ex. tous les logos à la même taille) | Forte | Médias |
| B04 | Importer / exporter des documents | Forte | Médias |
| B08 | Ajouter / éditer un calendrier | Forte | Types de contenus |
| B05 | Ajouter une nouvelle section | Moyenne | Types de contenus |
| B07 | Ajouter / éditer des formulaires | Moyenne | Types de contenus |
| B13 | Filtres dans les actualités (date, catégorie) | Moyenne | Publication via API |
| B14 | Tags et mots-clés sur les articles / actualités | Moyenne | Types de contenus |
| B10 | Modifier les images et vidéos de la page d’accueil | Faible | Types de contenus |
| B12 | Partage d’une actualité sur les réseaux sociaux et par mail | Faible | Bibliothèque de blocs |

## Types de contenus

L’éditeur gère sept types de contenus. Chacun a des champs structurés et, pour les types éditoriaux, un corps composé de blocs. Lorsqu’un CMS cible propose déjà un type équivalent (articles et pages WordPress, par exemple), le connecteur fait la correspondance.

| Type | Champs principaux | Besoins couverts | Lot |
| --- | --- | --- | --- |
| Article / actualité | Titre, chapô, image de une, corps en blocs, catégorie principale, tags, mots-clés, date de publication, statut, champs SEO, langue | B06, B01, B14 | 1 |
| Catégorie d’actualité | Nom, slug, description, ordre d’affichage | B01 | 1 |
| Événement (agenda public) | Titre, début / fin, lieu, description en blocs, type d’événement, lien ou formulaire d’inscription, export .ics | B08 | 1 |
| Calendrier éditorial | Vue de planification interne des publications programmées et des brouillons, par date | B08 | 1 |
| Page | Titre, slug, page parente, corps en blocs, champs SEO, langue | B05 | 2 |
| Formulaire | Nom, champs, adresse e-mail destinataire, message de confirmation, protection anti-robot | B07 | 2 |
| Page d’accueil | Zones fixes (bandeau, mises en avant, médias) dont images, vidéos et textes sont modifiables | B10 | 2 |

**Articles (B06).** Création, modification, duplication, suppression et archivage. Statuts : brouillon, programmé, publié, dépublié. Pas de statut « en relecture », puisqu’il n’y a pas de circuit de validation.

**Catégories et tags (B01, B14).** Gérés par tous les utilisateurs. Une catégorie principale par actualité, tags libres avec autocomplétion et fusion des doublons. Les « mots-clés » alimentent le SEO, les « tags » la navigation du site.

**Calendrier (B08).** Les deux sens sont retenus : un agenda d’événements publié sur le site (inscription, ajout à l’agenda du visiteur au format .ics, filtre par type) et un calendrier éditorial interne qui montre ce qui est programmé et quand.

**Nouvelle section (B05).** Création d’une nouvelle rubrique du site, c’est-à-dire une page ou un groupe de pages ajouté à la navigation (hypothèse H2).

**Formulaires (B07).** L’éditeur conçoit les formulaires (contact, inscription à un événement) et les publie sur le site : champs texte, e-mail, téléphone, liste, cases à cocher, sans pièce jointe, avec une protection anti-robot invisible (sans captcha à résoudre). La réception et le stockage des réponses restent à la charge du site ; l’éditeur fixe seulement l’adresse e-mail destinataire.

**Page d’accueil (B10).** Seuls les médias et textes des zones prévues sont modifiables, la structure reste celle du site **\[Hypothèse\]**.

## Bibliothèque de blocs

Le corps des contenus se compose en empilant des blocs par glisser-déposer, sur le modèle de l’éditeur de blocs de WordPress (Gutenberg), le plus répandu du marché. Les réglages de chaque bloc sont limités aux tailles et couleurs de la charte du site cible, ce qui garantit l’uniformité demandée en B11.

| Bloc | Usage et réglages | Besoins couverts | Lot |
| --- | --- | --- | --- |
| Texte riche | Paragraphes, intertitres, listes, liens, gras, italique, placement libre ; tailles et couleurs limitées à la charte | B09, B15 | 1 |
| Image | Image de la médiathèque, légende, texte alternatif obligatoire, alignement, habillage, pleine largeur | B03, B09 | 1 |
| Galerie photo | Grille de 2 à 4 colonnes, ouverture en plein écran | B03, B15 | 1 |
| Carrousel photo / vidéo | Défilement manuel ou automatique, mélange photos et vidéos | B02, B03, B15 | 1 |
| Vidéo YouTube / Vimeo | Intégration par collage de l’URL ; vignette affichée et vidéo chargée seulement au clic, pour ne déposer aucun cookie avant interaction ; pas d’hébergement de fichiers vidéo | B02, B15 | 1 |
| Icône | Choix dans une bibliothèque d’icônes, avec texte associé | B15 | 1 |
| Citation | Texte cité, auteur, fonction | B15 | 1 |
| Bouton / appel à l’action | Libellé, lien, style principal ou secondaire | B09 | 1 |
| Colonnes | Mise en page en 2 ou 3 colonnes contenant d’autres blocs | B09 | 1 |
| Document téléchargeable | PDF ou fichier bureautique de la médiathèque, avec nom et poids | B04 | 1 |
| Formulaire | Insère un formulaire conçu dans l’éditeur | B07 | 2 |
| Agenda | Prochains événements, filtrables par type | B08 | 2 |
| Partage | Boutons de partage pour les visiteurs (LinkedIn, Facebook, X, e-mail), sans publication automatique sur les comptes du client | B12 | 2 |

La liste des blocs est extensible : un nouveau bloc se déclare par un fichier de définition (champs, rendu HTML, correspondance avec le CMS cible), sans modifier le cœur de l’application.

## Fonctions d’édition

L’éditeur reprend l’ergonomie d’un back-office WordPress : liste des contenus filtrable, écran d’édition visuel, panneau latéral de réglages. Chaque utilisateur dispose de toutes les fonctions.

### Édition (B09)

- Éditeur visuel par blocs : ajout, déplacement, duplication et suppression ; barre d’outils contextuelle (gras, italique, lien, taille de texte, alignement).
- Placement libre des images : alignement, habillage, pleine largeur, recadrage selon les formats imposés.
- Annuler / rétablir et enregistrement automatique.
- Copier-coller depuis Word ou Google Docs avec nettoyage de la mise en forme.

### Brouillons, versions et programmation

- **Brouillons** enregistrés localement, repris plus tard, et partageables pour relecture (voir Prévisualisation).
- **Historique** des 10 dernières versions de chaque contenu, avec comparaison et restauration en un clic.
- **Programmation** d’une publication ou d’une dépublication à date et heure précises. Quand le CMS cible sait programmer (WordPress, par exemple), la date lui est transmise et la publication a lieu même si l’application est fermée. Sinon, l’application doit être ouverte à l’heure prévue, et l’interface en avertit l’utilisateur au moment de programmer.

### Médiathèque et formats (B02, B03, B04, B11)

- Médiathèque centrale : import par glisser-déposer, dossiers, recherche, remplacement d’un fichier sans changer son lien.
- **Formats imposés (B11)** : 4 à 5 préréglages définis à partir de la charte (logo, image de une, vignette, bandeau d’accueil, galerie) fixent ratio, dimensions et poids. À l’import, l’image est recadrée et optimisée automatiquement. Les formats sont paramétrables par site.
- **Documents (B04)** : import de PDF et fichiers bureautiques, 20 Mo maximum par fichier, pour téléchargement sur le site. Pas de conversion d’un fichier Word en page.
- **Export** : un contenu en PDF, et l’ensemble des contenus pour sauvegarde.

### Reprise de l’existant

Avant chaque analyse d’un site, l’éditeur demande l’autorisation à l’utilisateur, avec une case « Se souvenir de ma réponse » pour ce site (réglage modifiable ensuite). Une fois autorisée, l’analyse récupère les pages, actualités et images du site actuel et les convertit en contenus modifiables. Cette analyse sert aussi à relever la charte (polices, couleurs, gabarits) pour le rendu fidèle.

### SEO et langues

- Par contenu : titre SEO, méta-description, URL, image de partage social, avec des valeurs proposées automatiquement à partir du contenu.
- Les redirections des anciennes URL sont gérées par le site, pas par l’éditeur.
- **Langues** : l’utilisateur choisit un site monolingue ou multilingue ; en multilingue, chaque contenu a ses traductions liées.

## Prévisualisation fidèle

La prévisualisation montre le contenu exactement tel qu’il apparaîtra sur le site cible, avant publication. L’utilisateur choisit parmi trois modes, du plus fidèle au plus autonome :

1. **Aperçu natif du CMS** : l’éditeur envoie le contenu en brouillon au site, puis affiche dans l’application la page de prévisualisation du CMS. C’est le rendu réel, à 100 %. Disponible quand le CMS cible gère les brouillons (WordPress, Drupal, Strapi, Webflow…).
2. **Aperçu dans le gabarit du site** : après autorisation de l’utilisateur, l’éditeur récupère une page existante du site (en-tête, menu, pied de page, feuilles de styles, polices) et y injecte le contenu en cours, sans rien envoyer au site. Fonctionne hors connexion une fois le gabarit récupéré.
3. **Aperçu générique** : thème neutre paramétrable (polices, couleurs) quand aucun des deux autres modes n’est possible.

Chaque mode propose une bascule ordinateur / tablette / mobile.

**Partage pour relecture.** Un brouillon se partage de deux façons : un lien de prévisualisation du CMS (mode 1), ou un export de l’aperçu en page HTML autonome ou en PDF, envoyé par e-mail (modes 2 et 3).

## Publication via API : connecteurs

L’éditeur publie sur le site cible par l’API de son CMS, grâce à un connecteur par CMS. Un même utilisateur peut déclarer plusieurs sites, chacun avec son connecteur et ses identifiants, stockés chiffrés sur son poste.

### Connecteurs prioritaires

WordPress équipe 57,2 % des sites qui utilisent un CMS connu, loin devant les suivants ([W3Techs, 16 décembre 2026](https://w3techs.com/technologies/overview/content_management)). La priorité des connecteurs suit ces parts de marché, limitées aux CMS qui exposent une API d’écriture de contenus.

| CMS ou type de site | Part des sites à CMS | API de contenus | Lot |
| --- | --- | --- | --- |
| WordPress | 57,2 % | API REST native (articles, pages, catégories, tags, médias, brouillons, programmation) ; mots de passe d’application | 1 |
| Site sur mesure ou framework (Next.js, Nuxt…) | non mesuré | Connecteur REST/JSON générique, champs et URL paramétrables | 1 |
| Site statique ou hébergement simple | non mesuré | Export de fichiers HTML et images, dépôt par SFTP ou Git | 1 |
| Joomla | 1,5 % | API Web Services (Joomla 4 et plus) | 2 |
| Drupal | 0,9 % | JSON:API (intégré au cœur) | 2 |
| CMS headless (Strapi, Contentful, Directus) | non mesuré | API REST ou GraphQL natives | 2 |
| Shopify | 8,5 % | Admin API (pages et articles de blog) | 3 |
| Wix | 6,2 % | API Blog et CMS **\[À vérifier\]** | 3 |
| Webflow | 1,2 % | Data API (collections CMS) | 3 |

Squarespace (3,6 %) ne semble pas proposer d’API publique d’écriture de contenus et n’est pas prévu **\[À vérifier\]**.

### Format de publication au choix

Pour chaque site, l’utilisateur choisit ce que l’éditeur envoie :

- **HTML mis en forme** : le contenu arrive prêt à afficher, compatible avec tout CMS qui accepte du HTML. C’est le format par défaut de WordPress.
- **Blocs structurés (JSON)** : chaque bloc est envoyé avec son type et ses propriétés, et le site l’affiche avec ses propres gabarits. Adapté aux CMS headless et aux sites sur mesure.

### Cycle de publication

1. L’utilisateur clique sur « Publier » ou programme une date.
2. L’éditeur téléverse d’abord les médias, puis envoie le contenu au CMS.
3. Le CMS renvoie l’URL publiée, que l’éditeur conserve pour les mises à jour suivantes.
4. Une modification renvoie le contenu à la même adresse ; une dépublication le repasse en brouillon côté CMS.

**Filtres actualités (B13).** Les catégories, tags et dates sont envoyés au CMS ; les filtres affichés aux visiteurs sont ceux du site.

**Sécurité.** Connexion en HTTPS uniquement, identifiants du CMS (clé d’API, mot de passe d’application) chiffrés dans le trousseau du système d’exploitation.

## Exigences non fonctionnelles

- **Installation** : application de bureau pour Windows, installée sur chaque poste, avec mises à jour automatiques. Aucun serveur n’est hébergé par ce projet.
- **Données locales** : contenus, brouillons, versions et médiathèque stockés sur le poste, avec sauvegarde exportable. Travail hors connexion possible, sauf publication et aperçu natif du CMS.
- **Travail à plusieurs** : le CMS cible sert de référence commune ; avant de modifier un contenu, l’éditeur récupère sa dernière version publiée ou en brouillon sur le CMS.
- **Analyse de sites** : aucune analyse d’un site (reprise de contenus, capture du gabarit) sans autorisation de l’utilisateur, demandée à chaque fois sauf s’il a coché « Se souvenir de ma réponse » pour ce site.
- **Utilisateurs** : un seul profil, sans rôles ; chaque personne qui utilise l’éditeur peut tout faire.
- **Accessibilité** : les contenus produits doivent permettre au site d’atteindre le RGAA niveau AA. L’éditeur impose un texte alternatif sur chaque image et une hiérarchie de titres correcte ; les sous-titres vidéo sont recommandés sans être bloquants.
- **Langue de l’interface** : français ; contenus mono ou multilingues au choix de l’utilisateur.
- **Hors périmètre** : réception, conservation et export des réponses aux formulaires, gestion du consentement aux cookies et redirections, qui relèvent du site cible.

## Décisions et hypothèses

Les décisions ci-dessous sont issues des réponses au questionnaire de cadrage ; les hypothèses restantes sont à valider.

### Décisions prises

| Sujet | Décision |
| --- | --- |
| Architecture | Application de bureau générique pour Windows, installée sur chaque poste, sans serveur hébergé par ce projet |
| Site cible | Aucun CMS imposé : connecteurs vers les CMS les plus utilisés, plus une API REST générique |
| Format envoyé | Au choix de l’utilisateur : HTML ou blocs structurés |
| Prévisualisation | Rendu fidèle au site cible ; toute analyse d’un site est soumise à l’autorisation de l’utilisateur, avec option « se souvenir » |
| Utilisateurs | Pas de rôles ni de validation : chacun peut tout faire ; le CMS cible sert de référence commune pour les brouillons partagés et le travail à plusieurs |
| Brouillons et versions | Brouillons partageables, 10 dernières versions conservées, programmation de publication (éditeur ouvert à l’heure dite si le CMS ne sait pas programmer) |
| Calendrier | Agenda public et calendrier éditorial interne |
| Formulaires | Contact et inscription, envoi à une adresse e-mail, sans pièce jointe, anti-robot invisible ; réponses gérées par le site, aucun export depuis l’éditeur |
| Documents | PDF et bureautique, 20 Mo maximum, en téléchargement ; export PDF et sauvegarde complète |
| Vidéos | YouTube et Vimeo uniquement, pas d’hébergement |
| Langues | Monolingue ou multilingue, au choix de l’utilisateur |
| SEO et accessibilité | Champs SEO saisis par l’utilisateur ; objectif RGAA AA ; redirections gérées par le site |

### Hypothèses restantes

| N° | Hypothèse | Impact si elle tombe |
| --- | --- | --- |
| H1 | Lot 1 = besoins forts + connecteurs WordPress, REST générique et export statique ; lot 2 = besoins moyens et faibles + Joomla, Drupal, CMS headless ; lot 3 = Shopify, Wix, Webflow | Planning et chiffrage |
| H2 | « Nouvelle section » = nouvelle rubrique du site | Ajout d’un gestionnaire de menu ou d’un bloc |
| H3 | Page d’accueil : seuls médias et textes modifiables | Composition libre = effort plus important |

## Questions ouvertes

Un point reste à vérifier en interne avant chiffrage ; toutes les questions de cadrage posées jusqu’ici ont reçu une réponse.

- [ ] **API Wix et Squarespace** : confirmer ce que leurs API permettent de publier avant de figer la liste des connecteurs du lot 3.
