# État d'avancement

Mis à jour le 17 décembre 2026.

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

## En cours : CI Windows et mises à jour automatiques (branche `feat/ci-mises-a-jour`)

- GitHub Actions (`.github/workflows/build-windows.yml`) : sur Windows, tests, typage et construction de l'installeur à chaque push sur `main` et chaque PR ; l'installeur se télécharge dans les artefacts du run.
- Tag `v*` : l'installeur part dans une release GitHub en brouillon ; une fois la release publiée par Kia, les postes installés la récupèrent.
- `src/main/updater.ts` (electron-updater) : vérification au démarrage puis toutes les 6 heures, téléchargement en arrière-plan, proposition de redémarrer ; inactif en développement.
- Vérifié dans le cloud (Linux) : 43 tests, typage et build passent. La construction Windows sera vérifiée par le premier run de la CI.

## Questions ouvertes à poser au client

1. **Extension d'agenda WordPress** : laquelle est installée (ou à installer) ? WordPress n'a pas de type « événement » ; sans réponse, les événements ne se publient que par le REST générique ou l'export statique.
2. **Certificat de signature de code** : le client en fournit-il un pour signer l'installeur Windows ? Sans certificat, Windows affiche un avertissement à l'installation.
3. **Reprise du site actuel** : le client autorise-t-il l'analyse de son site pour récupérer pages et images ?
4. **API Wix et Squarespace** : à vérifier avant de figer le lot 3.

## Hypothèses retenues en attendant (voir README)

Coffre des identifiants par DPAPI (`safeStorage`) ; champs SEO non envoyés à WordPress ; script des blocs (`RUNTIME_JS`) à charger par le site ; dépôt Git de l'export statique non développé ; mises à jour automatiques non branchées.

## Prochaines étapes

1. Kia teste la V1 sous Windows et remonte les corrections ; fusion de la PR #1.
2. Fusion de la CI Windows et des mises à jour automatiques ; premier tag `v0.1.0` pour une release.
3. Lot 2 : formulaires (B07), nouvelle section avec menu (B05), page d'accueil (B10), partage social (B12), filtres (B13) ; connecteurs Joomla, Drupal, headless ; dépôt Git pour l'export statique.
4. Lot 3 : connecteurs Shopify, Wix, Webflow.
