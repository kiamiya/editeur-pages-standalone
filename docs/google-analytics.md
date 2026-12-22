# Google Analytics : statistiques et balise de suivi

Ajouté le 22 décembre 2026 pour la version 0.1.3 (hors des 15 besoins du client).

L'éditeur **lit** les statistiques d'une propriété Google Analytics 4 et les affiche dans « Ressources › Statistiques ». Il ne modifie rien dans Google Analytics. Il peut aussi **installer la balise de suivi** sur le site et **lire les balises déjà présentes** ; lecture des statistiques et balise s'utilisent ensemble ou séparément.

## Lire les statistiques : brancher (une fois par poste)

1. **Google Cloud** : dans un projet (existant ou nouveau), activer [Google Analytics Data API](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com).
2. **Compte de service** : [Comptes de service](https://console.cloud.google.com/iam-admin/serviceaccounts) › créer un compte, sans rôle › Clés › Ajouter une clé › JSON. Un fichier se télécharge.
3. **Google Analytics** : Administration › Gestion des accès à la propriété › ajouter l'adresse du compte de service (`…@….iam.gserviceaccount.com`) avec le rôle « Lecteur ».
4. **Éditeur** : « Configuration › Outils connectés », encadré « Statistiques du site : Google Analytics » : saisir l'ID de la propriété (un nombre, pas l'ID de mesure `G-…`), importer le fichier de la clé, tester, enregistrer. Supprimer ensuite le fichier téléchargé.

Un collègue qui ouvre le même projet n'a que la clé à importer : l'ID de propriété est dans le projet.

## Balise de suivi

« Outils connectés », encadré « Balise de suivi ».

**Lire les balises** : l'éditeur lit une page du site (autorisation demandée la première fois, comme pour toute lecture) et liste Google Analytics 4, Google Tag Manager (et les ID Google Analytics de son conteneur), les anciennes balises Universal Analytics, et d'autres outils connus (Matomo, Meta, Hotjar, Clarity…). À faire avant d'installer : deux balises identiques comptent chaque visite deux fois.

**Installer la balise** : saisir l'ID de mesure `G-…` (Google Analytics › Administration › Flux de données).

| Site cible | Installation |
|---|---|
| Export statique (dossier, SFTP, Git) | Automatique, sur les pages déjà publiées et les suivantes. Leur contenu n'est pas modifié : seul un appel à `assets/mesure-audience.js` est ajouté. Le bouton « Retirer la balise » enlève tout |
| WordPress | L'éditeur prépare une extension `.zip` à téléverser une fois (l'API de WordPress n'installe que des extensions de son annuaire). Les visites des personnes qui rédigent le site ne sont pas comptées |
| Shopify, Wix, Webflow, Joomla, Drupal, headless, API REST | Code à copier et à coller avant `</head>` ; l'endroit est indiqué dans l'éditeur |

**Accord des visiteurs** : Google Analytics dépose des cookies soumis à consentement. Deux choix :

- **Bandeau de l'éditeur** (par défaut) : « Refuser » et « Accepter » de même présentation, Google n'est appelé qu'après accord, choix gardé six mois. Un petit bouton « Cookies » permet de changer d'avis ; un lien vers `#cookies` dans la page le remplace. Bandeau en français seulement.
- **Bandeau du site** : la balise démarre refusée (mode Consentement de Google) et attend l'accord envoyé par l'outil du site. Google reçoit alors des signaux sans cookie avant l'accord : à faire valider par le responsable des données du client.

L'aperçu de l'éditeur ne contient jamais la balise.

## Ce que montre l'écran

- Périodes de 7, 28 ou 90 jours complets, jusqu'à hier (le jour en cours est partiel), comparées à la période précédente.
- Visiteurs (`activeUsers`), visites (`sessions`), pages vues (`screenPageViews`), durée moyenne d'une visite (`averageSessionDuration`).
- Courbe par jour, avec tableau.
- Pages les plus vues (200 au plus) ; celles publiées depuis l'éditeur portent leur titre et s'ouvrent d'un clic (rapprochement par le chemin de l'adresse).
- Provenance des visites et appareils.

## Sécurité

- La clé est chiffrée dans le coffre du poste (`analytics:<id>`), jamais dans `projet.json` ni transmise à l'interface. « Retirer » l'efface du poste ; pour la révoquer partout, la supprimer dans Google Cloud.
- Accès demandé : `analytics.readonly`. Le jeton est toujours demandé à `oauth2.googleapis.com`, quelle que soit l'adresse écrite dans le fichier.

## Technique

- `src/main/analytics/google.ts` : jeton signé (sans dépendance ajoutée) et API Google Analytics Data v1beta, un seul appel `batchRunReports` de cinq rapports par affichage.
- `src/shared/analytics.ts` : réglages, périodes, rapprochement avec les contenus, libellés français.
- `src/renderer/src/components/AnalyticsPanel.tsx` (branchement), `views/Stats.tsx` et `components/LineChart.tsx` (écran).
- `src/shared/audienceTag.ts` : code de la balise et reconnaissance des balises ; `src/main/analytics/tags.ts` : lecture d'une page et extension WordPress ; `StaticConnector.applyAudienceTag` : pose et retrait ; `components/AudienceTagPanel.tsx` : écran.
- Tests : `tests/analytics.test.ts` (faux Google), `tests/balise-suivi.test.ts`.

## Limites

- **Clé refusée par Google Cloud** : les organisations Google Cloud créées depuis le 3 mai 2024 bloquent par défaut la création de clés de compte de service ([documentation](https://docs.cloud.google.com/organization-policy/manage-baseline-constraints)). Leur administrateur doit l'autoriser pour le projet concerné. Une connexion par compte Google serait l'alternative ; elle demande d'enregistrer l'éditeur auprès de Google.
- Google peut masquer les petits volumes ; l'écran le signale.
- **Pas encore vérifié** : lecture d'une vraie propriété, extension sur un vrai WordPress.
