# Mises à jour de l'éditeur

## Ce que voit l'utilisateur

- Au démarrage (après quelques secondes), puis toutes les 6 heures, l'éditeur regarde s'il existe une **release publiée** plus récente sur GitHub (`kiamiya/editeur-pages-standalone`, dépôt public : aucun jeton sur les postes).
- Si oui, une fenêtre propose : « La version X de l'éditeur est disponible (vous avez la Y). Voulez-vous remplacer votre version par la nouvelle ? », avec les nouveautés (texte de la release) et trois boutons :
  - **Installer la nouvelle version** : téléchargement (progression dans la barre des tâches et à l'écran), puis « Redémarrer maintenant » ou « À la fermeture ». L'installeur remplace la version actuelle et relance l'éditeur ;
  - **Plus tard** : rien n'est téléchargé ; la proposition reste dans l'écran « Mises à jour » et revient au prochain démarrage ;
  - **Ignorer cette version** : elle n'est plus proposée automatiquement ; la version suivante le sera.
- **Rien n'est téléchargé ni installé sans l'accord de l'utilisateur.** Projets, réglages et identifiants (coffre du poste) sont conservés.
- Écran **Configuration › Mises à jour** : version installée, dernière vérification, bouton « Rechercher une nouvelle version » (propose aussi une version ignorée), installation, case « Rechercher automatiquement » (préférence du poste, fichier `mises-a-jour.json` du dossier utilisateur). Une pastille signale une nouvelle version dans le menu.
- Hors ligne : la vérification automatique échoue en silence ; l'écran affiche le message.
- En développement (`npm run dev`) les mises à jour sont désactivées.

Code : `src/main/updates.ts` (logique, testée dans `tests/mises-a-jour.test.ts`), `src/main/updater.ts` (branchement Electron et IPC), `src/renderer/src/views/Updates.tsx`.

## Publier une nouvelle version

1. **Numéro de version** : dans une PR, passer `version` de `package.json` au nouveau numéro (`0.2.0`…) et le fusionner sur `main`. Les postes ne se voient proposer qu'une version **supérieure** à la leur.
2. **Tag** : créer le tag `v` + numéro sur `main` (ex. `v0.2.0`), par GitHub (« Releases › Draft a new release › Choose a tag › Create new tag ») ou en ligne de commande :
   ```bash
   git checkout main && git pull
   git tag v0.2.0
   git push origin v0.2.0
   ```
   La CI « Build Windows » vérifie que le tag correspond à `package.json`, lance les tests, construit l'installeur et le dépose dans une **release brouillon** `v0.2.0` (fichiers `.exe`, `.exe.blockmap`, `latest.yml`).
3. **Notes** : dans GitHub, Releases, ouvrir le brouillon et écrire les nouveautés en français : c'est le texte affiché dans la fenêtre de proposition.
4. **Publier** la release (« Publish release »), case « Set as a pre-release » **décochée** et « Set as the latest release » cochée. Attendre le brouillon de la CI (environ 6 minutes après le tag) plutôt que de créer la release à la main. Dès cet instant, les éditeurs installés la proposent à leur prochaine vérification. Un brouillon ou une pré-version n'est jamais proposé.

Message « No published versions on GitHub » dans l'éditeur : toutes les releases publiées sont en « Pre-release ». Modifier la dernière et la passer en « latest release », après avoir vérifié qu'elle contient l'`.exe`, l'`.exe.blockmap` et `latest.yml`.

Retirer une version proposée par erreur : repasser la release en brouillon (ou la supprimer). Les postes déjà mis à jour la gardent : publier alors une version corrective supérieure.

## Limites

- Sans certificat de signature, Windows SmartScreen peut avertir à la première installation ; la mise à jour, téléchargée par l'éditeur, s'installe en principe sans cet avertissement (à vérifier lors de la première mise à jour réelle). Certificat : décision au moment de la release client.
- La mise à jour s'installe pour l'utilisateur courant (installeur NSIS par utilisateur) : pas de droits administrateur nécessaires.
