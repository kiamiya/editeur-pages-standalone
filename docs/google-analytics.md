# Statistiques du site : Google Analytics

Ajouté le 22 décembre 2026 pour la version 0.1.3 (hors des 15 besoins du client).

L'éditeur **lit** les statistiques d'une propriété Google Analytics 4 et les affiche dans « Ressources › Statistiques ». Il ne modifie rien dans Google Analytics et **n'installe pas la balise de suivi** : le site doit déjà être mesuré.

## Brancher (une fois par poste)

1. **Google Cloud** : dans un projet (existant ou nouveau), activer [Google Analytics Data API](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com).
2. **Compte de service** : [Comptes de service](https://console.cloud.google.com/iam-admin/serviceaccounts) › créer un compte, sans rôle › Clés › Ajouter une clé › JSON. Un fichier se télécharge.
3. **Google Analytics** : Administration › Gestion des accès à la propriété › ajouter l'adresse du compte de service (`…@….iam.gserviceaccount.com`) avec le rôle « Lecteur ».
4. **Éditeur** : « Configuration › Outils connectés », encadré « Statistiques du site : Google Analytics » : saisir l'ID de la propriété (un nombre, pas l'ID de mesure `G-…`), importer le fichier de la clé, tester, enregistrer. Supprimer ensuite le fichier téléchargé.

Un collègue qui ouvre le même projet n'a que la clé à importer : l'ID de propriété est dans le projet.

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
- Tests : `tests/analytics.test.ts` (faux Google).

## Limites

- **Clé refusée par Google Cloud** : les organisations Google Cloud créées depuis le 3 mai 2024 bloquent par défaut la création de clés de compte de service ([documentation](https://docs.cloud.google.com/organization-policy/manage-baseline-constraints)). Leur administrateur doit l'autoriser pour le projet concerné. Une connexion par compte Google serait l'alternative ; elle demande d'enregistrer l'éditeur auprès de Google.
- Google peut masquer les petits volumes ; l'écran le signale.
- **Pas encore vérifié** : lecture d'une vraie propriété.
