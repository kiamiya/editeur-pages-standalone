# Contexte pour Claude

Ce dépôt contient l'éditeur de pages standalone développé pour la refonte du site d'un client. Tout le contexte du projet est ici : une nouvelle session doit pouvoir reprendre sans autre source.

**Lire d'abord, dans cet ordre :**
1. `docs/etat-avancement.md` : où on en est, questions client ouvertes, prochaines étapes.
2. `docs/decisions.md` : décisions déjà prises par Kia. Ne pas les rediscuter.
3. `docs/besoins-client.md` : les 15 besoins (B01–B15) et leur état.
4. `docs/specs/cahier-des-charges.md` et `docs/specs/architecture-et-api.md` : spécifications de référence.
5. `docs/specs/questions-client.md` : questionnaire de cadrage et réponses.
6. `README.md` : architecture du code, commandes, hypothèses à valider.

**Source des besoins** : `docs/sources/Prif-Refonte site web-Listing URL 101226.xlsx`, onglet « Besoins éditos » uniquement (ignorer le premier onglet).

## Règles de travail

- Langue : français pour l'interface, les documents, les messages de commit et les échanges avec Kia.
- Cible : Windows 10/11 uniquement. Stack : Electron + React + TypeScript.
- Marquer les hypothèses et poser les questions au fil de l'eau ; les réponses que Kia ne connaît pas deviennent des questions pour le client (`docs/etat-avancement.md`).
- Livrer par pull request sur `kiamiya/editeur-pages-standalone`.
- Après une avancée ou une décision, mettre à jour `docs/etat-avancement.md` et `docs/decisions.md` dans la même PR.
- Ne jamais écrire de secret dans le dossier de projet de l'éditeur ni dans le dépôt.

## Commandes

```bash
npm install
npm run dev        # application en développement
npm test           # Vitest
npm run typecheck
npm run build
npm run dist:win   # installeur Windows
```

## Repères dans le code

- `src/shared/blocks.ts` : catalogue de blocs, rendu HTML (spécification HTML des blocs), contrôles avant publication.
- `src/main/connectors/` : contrat commun (`types.ts`) et connecteurs ; en ajouter un sans toucher à l'éditeur.
- `src/main/publish.ts` : orchestration d'une publication.
- `src/main/index.ts` : fenêtres, IPC, protocole `edmedia://` (médias et aperçu).
- `src/main/mcp/` : serveur MCP « Assistant IA » (outils pour une IA, serveur local, réglages) ; passerelle stdio dans `resources/mcp-bridge.cjs`. Voir `docs/assistant-ia-mcp.md`.
- `src/main/analytics/` : statistiques Google Analytics (lecture seule) et balise de suivi. Voir `docs/google-analytics.md`.
- `src/renderer/src/views/` : écrans.
