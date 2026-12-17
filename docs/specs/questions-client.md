# Questions de cadrage client – Éditeur de pages standalone

Dec 17, 2026 · @Kia

## Contexte

L’éditeur est une application générique, installée sur le poste de chaque utilisateur, qui publie sur n’importe quel site via des connecteurs API. Chaque utilisateur dispose de tous les droits : il n’y a ni rôles ni circuit de validation.

La plupart des points de cadrage sont tranchés (tableau ci-dessous). Il reste 8 questions à poser au client et 1 point à trancher en interne.

## Décisions arrêtées

| Sujet | Décision |
| --- | --- |
| Architecture | Application standalone pour Windows, installée sur chaque poste, sans dépendance à la technologie du site |
| Format publié | Au choix de l’utilisateur : HTML mis en forme ou blocs structurés (JSON) |
| Prévisualisation | Rendu fidèle au site (charte, polices, gabarits) |
| Utilisateurs | Chaque utilisateur peut tout faire, y compris modifier la page d’accueil, les catégories et les tags |
| Brouillons | Enregistrement et lien de prévisualisation partageable ; les brouillons partagés sont stockés dans le CMS du site, qui sert de référence commune entre les postes |
| Versions | 10 dernières versions par page, restauration en un clic |
| Planification | Publication et dépublication programmées ; la date est transmise au CMS qui le gère, et sur un site sur mesure ou statique la publication ne part que si l’éditeur est ouvert, avec un avertissement dans l’interface |
| Calendrier | Les deux : agenda d’événements public (avec export .ics) et calendrier éditorial interne |
| Formulaires | Contact et inscription ; réponses envoyées par e-mail à une adresse par formulaire, sans stockage ni export depuis l’éditeur ; anti-robot invisible, sans pièce jointe |
| Documents | PDF et bureautique mis en téléchargement, 20 Mo maximum ; export PDF d’un article et sauvegarde complète ; médiathèque centrale |
| Vidéos | Intégration YouTube et Vimeo, sans hébergement de fichiers vidéo |
| Images | Recadrage automatique selon des formats définis à partir de la charte |
| Mise en forme | Gras, italique, titres, listes, liens et placement d’images libres ; tailles et couleurs limitées à la charte |
| Partage social | Boutons LinkedIn, Facebook, X et e-mail pour les visiteurs |
| Widgets | Texte, icône, galerie, carrousel, YouTube, plus bouton d’action et citation |
| SEO | Titre, méta-description, URL et image de partage saisis par l’utilisateur, pré-remplis automatiquement |
| Redirections | Gérées par le site, à partir du listing d’URL existant |
| Langues | Multilingue activable au choix de l’utilisateur |
| Accessibilité | Objectif RGAA AA : texte alternatif obligatoire, hiérarchie de titres contrôlée, sous-titres recommandés |
| RGPD | Hors périmètre : l’éditeur ne stocke ni n’héberge de données de visiteurs |
| Analyse du site existant | L’application demande l’autorisation de l’utilisateur avant chaque analyse, avec une option « se souvenir de mon choix » |

## Connexion au site : modèles du marché

Un connecteur WordPress et un connecteur générique couvrent à eux deux environ 90 % des sites : WordPress détient 57,9 % du marché des CMS et 32,3 % des sites n’utilisent aucun CMS détecté (W3Techs, 13 novembre 2026, [source](https://searchenginejournal.com/cms-market-share-trends-top-content-management-systems-nov-2026/596729)).

| CMS | Part du marché CMS | API de publication à cibler | Priorité proposée |
| --- | --- | --- | --- |
| WordPress | 57,9 % | REST API native (`/wp-json/wp/v2`), mots de passe d’application | Lot 1 |
| Aucun CMS (site sur mesure ou statique) | 32,3 % des sites | Connecteur générique : API REST configurable ou webhook, ou dépôt de fichiers HTML (SFTP, Git) | Lot 1 |
| Shopify | 7,9 % | Admin API (pages et articles de blog) | Lot 2 |
| Wix | 6,2 % | API REST Wix (blog, CMS) | Lot 2 |
| Squarespace | 3,6 % | Pas d’API publique d’écriture de pages connue, à confirmer | Non prévu |
| Joomla | 1,6 % | Web Services API (Joomla 4 et plus) | Lot 3 |
| Webflow | 1,2 % | Data API (collections CMS) | Lot 3 |
| Drupal | 0,9 % | JSON:API (module du cœur) | Lot 3 |

Les noms d’API et l’avis sur Squarespace viennent de nos connaissances et doivent être vérifiés dans la documentation de chaque éditeur avant le développement.

## Questions restantes pour le client

1. Nous autorisez-vous à analyser automatiquement votre site actuel pour récupérer les pages existantes et leurs images ? Y a-t-il des zones à exclure (espace membre, pages privées) ?
2. Sur quelle technologie votre nouveau site est-il construit, et qui le développe ? Cela détermine le connecteur à activer en premier.
3. Pouvez-vous nous fournir un accès de test à l’API du site (ou les identifiants de l’environnement de recette) et sa charte graphique (feuilles de style, polices) pour garantir un rendu fidèle ?
4. Disposez-vous d’un outil de gestion du consentement aux cookies sur le site ? Les vidéos YouTube et les boutons de partage déposent des cookies tiers.
5. Les événements de l’agenda doivent-ils être importés d’un outil existant (Google Agenda, Outlook, autre) ?
6. Dans quelles langues le site sera-t-il publié au lancement ?
7. Si le site est sous WordPress, quelle extension gère l’agenda des événements (The Events Calendar, Modern Events Calendar, autre) ? WordPress ne propose pas de type « événement » par défaut, et l’éditeur doit publier dans le format de cette extension.
8. Pouvez-vous fournir un certificat de signature de code au nom de votre organisation pour signer l’installeur Windows ? Sans signature, Windows affiche un avertissement de sécurité à l’installation sur chaque poste.

## Points à trancher en interne

- **Analyse du site actuel :** l’autorisation est demandée à l’utilisateur dans l’application ; reste à choisir l’outil de récupération des pages et images, et le format dans lequel elles sont converties en pages de l’éditeur.
