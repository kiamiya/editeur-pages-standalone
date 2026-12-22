# Éditeur de pages standalone

Application de bureau Windows pour composer des actualités, pages et événements en blocs, les prévisualiser dans l’habillage réel du site, puis les publier sur le site via un connecteur (WordPress, API REST générique ou export statique).

Pas de serveur central, pas de rôles : chaque poste a l’application, et le CMS du site sert de référence commune pour les brouillons partagés.

Contexte complet du projet (spécifications, décisions, état d’avancement) : voir `CLAUDE.md` et le dossier `docs/`.

## Démarrer

```bash
npm install
npm run dev        # lance l’application en développement
npm test           # tests (Vitest)
npm run typecheck
npm run dist:win   # installeur Windows (NSIS) dans dist/
```

Prérequis : Node.js 22 ou plus. L’installeur se construit sous Windows (ou en CI Windows).

## Ce que couvre cette première version (lot 1, priorités fortes)

| Besoin | Où |
|---|---|
| B06 Rédiger des articles | `views/Editor.tsx`, statuts brouillon / programmé / publié / archivé, duplication, suppression |
| B01 Catégories d’actualités, B14 tags | `views/Taxonomies.tsx` : création, ordre, fusion des doublons ; catégorie principale = première choisie |
| B09 Mise en forme flexible | Texte riche Tiptap (gras, italique, souligné, listes, liens, alignement ; tailles et couleurs limitées à la charte), placement des images (habillage gauche/droite, centré, pleine largeur), colonnes, annuler/rétablir, collage Word nettoyé |
| B15 Widgets, B02 vidéos, B03 photos | Blocs texte, intertitre, image, galerie, carrousel photo/vidéo, vidéo YouTube/Vimeo, icône, citation, bouton, colonnes, document |
| B11 Formats imposés | 5 formats paramétrables (logo, une, vignette, bandeau, galerie), recadrage au point focal et compression avant envoi |
| B04 Documents | Import PDF et bureautique (20 Mo max), bloc document avec nom et poids ; export PDF / HTML d’un contenu ; sauvegarde complète |
| B08 Calendrier | Type Événement (agenda public, export .ics) et calendrier éditorial mensuel |

Également : 10 dernières versions par contenu avec restauration, enregistrement automatique, aperçu fidèle (gabarit capturé du site, thème générique, aperçu réel sur le site), bascule ordinateur / tablette / mobile, SEO (titre, méta-description proposée automatiquement, mots-clés), multilingue avec traductions liées, détection des conflits entre postes, programmation (déléguée à WordPress, sinon locale), reprise du site existant avec autorisation demandée la première fois que l’utilisateur demande de lire un site, panneau « Outils connectés » pour brancher et configurer tous les outils, respect de robots.txt, texte alternatif obligatoire et contrôle de la hiérarchie des titres.

## Architecture

```
src/shared/      modèle de données, rendu HTML des blocs, contrôles, .ics, catalogue des outils branchables (catalog.ts)
src/main/        processus principal Electron
  project/       dossier de projet (JSON, versions)
  media/         médiathèque et formats (sharp)
  connectors/    contrat commun + WordPress (avec extensions d’agenda : wpEvents.ts), REST générique, export statique (SFTP)
  publish.ts     ordre de publication : médias → catégories/tags → contenu, conflits, déduplication
  preview/       capture du gabarit et assemblage de l’aperçu
  importer/      reprise du site (sitemap, robots.txt, conversion HTML → blocs)
  consent.ts     autorisation demandée la première fois qu’on lit un site, puis retenue
  secrets.ts     coffre chiffré (safeStorage, DPAPI sous Windows)
  scheduler.ts   publication programmée locale
  updater.ts     mises à jour (releases GitHub) : branchement Electron ; logique dans updates.ts
  analytics/     lecture de Google Analytics (docs/google-analytics.md)
  mcp/           serveur MCP « Assistant IA » : outils pour une IA, serveur local, réglages (docs/assistant-ia-mcp.md)
src/preload/     pont sécurisé vers l’interface
src/renderer/    interface React
resources/       passerelle stdio du serveur MCP (Claude Desktop)
tests/           tests Vitest
```

Le HTML produit par `src/shared/blocks.ts` est la spécification HTML de chaque bloc. Un site qui reçoit les blocs en JSON doit les afficher avec ce même HTML pour garder un rendu fidèle. Le script `RUNTIME_JS` et la feuille `BLOCKS_CSS` (vidéos chargées au clic, carrousel) doivent être chargés une fois par le site ; l’export statique les dépose dans `assets/`.

## Assistant IA (MCP)

« Configuration › Assistant IA (MCP) » branche une IA (Claude Desktop, Claude Code, Cursor, VS Code…) sur l’éditeur par le protocole MCP : elle lit et rédige dans le projet ouvert, et chaque publication demande l’accord de l’utilisateur. Détail et garde-fous : `docs/assistant-ia-mcp.md`.

## Statistiques (Google Analytics)

« Ressources › Statistiques » affiche la fréquentation du site lue dans Google Analytics 4, branché dans « Outils connectés ». Lecture seule, clé dans le coffre du poste. « Outils connectés » permet aussi d’installer la balise de suivi sur le site et de lire celles qui s’y trouvent. Mise en route et limites : `docs/google-analytics.md`.

## Hypothèses à valider

1. **Coffre des identifiants** : chiffrement par `safeStorage` d’Electron (DPAPI, lié à la session Windows) plutôt que le Gestionnaire d’identifiants Windows. La sécurité est équivalente pour l’utilisateur et le code est plus simple à maintenir.
2. **Événements sur WordPress** : WordPress n’a pas de type « événement ». Dans « Outils connectés › WordPress › Extension d’agenda », l’utilisateur choisit The Events Calendar (API native `tribe/events/v1`) ou toute autre extension dont le type est exposé à l’API (Events Manager, Modern Events Calendar, ACF…), avec la correspondance de ses champs de date, lieu et inscription. Les formats de The Events Calendar viennent de sa documentation publique : à vérifier sur un site réel.
3. **Champs SEO sur WordPress** : titre et méta-description SEO ne sont pas envoyés à WordPress (Yoast ou Rank Math ne les exposent pas en écriture par défaut). Ils servent à l’export statique et au connecteur REST.
4. **Script des blocs sur WordPress** : les vidéos au clic et le carrousel ont besoin de `RUNTIME_JS` sur le site. Sans lui, la vidéo s’ouvre sur YouTube ou Vimeo et le carrousel s’affiche en liste.
5. **Export statique** : dépôt par dossier local et SFTP. Le dépôt par Git est prévu mais pas encore développé.
6. **Mises à jour** : via les releases GitHub publiées du dépôt. L’éditeur propose la nouvelle version et ne la télécharge et l’installe qu’avec l’accord de l’utilisateur (écran « Configuration › Mises à jour »). La CI construit l’installeur à chaque push ; un tag `v*` crée une release brouillon, que Kia publie pour la diffuser. Procédure : `docs/mises-a-jour.md`.
7. **Signature de l’installeur** : un certificat de signature de code sera nécessaire ; la question se pose à la release client, pas avant.

## Hors de cette version

Formulaires (B07), nouvelle section (B05), page d’accueil (B10), filtres actualités côté site (B13), partage social (B12) : lot 2. Connecteurs Joomla, Drupal, headless (lot 2) ; Shopify, Wix, Webflow (lot 3).
