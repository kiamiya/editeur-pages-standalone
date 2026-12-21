# Assistant IA : serveur MCP de l’éditeur

Ajouté le 21 décembre 2026 à la demande de Kia (hors des 15 besoins du client). Garde-fous ci-dessous validés par Kia le 21/12.

L’éditeur embarque un serveur [MCP](https://modelcontextprotocol.io) (Model Context Protocol). Une IA compatible (Claude Desktop, Claude Code, Cursor, GitHub Copilot dans VS Code…) peut s’y brancher et travailler dans le projet ouvert : rédiger ou reprendre des contenus, proposer des catégories, écrire les textes alternatifs des images, vérifier un contenu avant publication.

## Mise en route (utilisateur)

1. Menu « Configuration › Assistant IA (MCP) » : cocher « Activer le serveur MCP sur ce poste ».
2. Copier le bloc qui correspond à l’IA :
   - **Claude Desktop** : bouton « Ajouter l’éditeur à Claude Desktop ». Il inscrit l’éditeur dans `%APPDATA%\Claude\claude_desktop_config.json` en gardant les autres réglages (copie `.bak`, fichier illisible jamais écrasé). À la main : ouvrir ce fichier avec le Bloc-notes et y coller le bloc `mcpServers` affiché. Puis quitter complètement Claude Desktop (icône près de l’horloge › Quitter) et le relancer ; « + › Connecteurs » doit afficher « editeur-pages ». Journal en cas de souci : `%APPDATA%\Claude\logs\mcp-server-editeur-pages.log`.
     Le menu « Settings › Developer › Edit Config » cité par la [documentation MCP](https://modelcontextprotocol.io/docs/develop/connect-local-servers) est celui de la fenêtre de réglages de l’application (menu de l’application), pas les réglages du compte dans la fenêtre de conversation : Kia ne l’a pas trouvé le 21/12, d’où le bouton.
   - **Claude Code** : commande `claude mcp add --transport http …` à lancer dans un terminal.
   - **Cursor, VS Code et autres clients HTTP** : bloc `mcpServers` de type `http`, avec l’en-tête `Authorization`.
3. L’éditeur doit rester ouvert pendant que l’IA travaille.

## Ce que l’IA peut faire (outils)

| Outil | Rôle |
|---|---|
| `infos_projet` | Nom, langues, site cible et ses capacités, formats d’images, nombre de contenus |
| `catalogue_blocs` | Types de blocs, propriétés et exemples |
| `lister_contenus`, `lire_contenu` | Liste filtrable (type, statut, texte) et contenu complet au format du dossier de projet |
| `creer_contenu`, `modifier_contenu` | Brouillon local d’actualité, de page ou d’événement ; modification des seuls champs fournis |
| `verifier_contenu`, `apercu_html` | Contrôles d’avant publication ; HTML produit par les blocs |
| `lister_taxonomies`, `creer_taxonomie` | Catégories et tags (pas de doublon de nom) |
| `lister_medias`, `modifier_media` | Médiathèque ; texte alternatif, légende, crédit |
| `lister_formulaires` | Formulaires à insérer avec un bloc « form » |
| `publier_contenu` | Brouillon distant, programmation ou publication, **après accord de l’utilisateur dans l’éditeur** |

L’IA **ne peut pas** supprimer un contenu, ajouter un fichier à la médiathèque, modifier les outils connectés, lire ou changer les identifiants.

## Garde-fous

- **Publication** : chaque demande de l’IA ouvre une fenêtre « Accepter / Refuser » dans l’éditeur ; « Refuser » est le choix par défaut. Sans accord, rien n’est envoyé.
- **Versions** : chaque création ou modification par l’IA crée une version (« Créé / Modifié par l’assistant IA »), restaurable dans l’historique du contenu. Un contenu ouvert à l’écran se recharge et un message le signale.
- **Blocs** : chaque bloc reçu est contrôlé (type, propriétés, colonnes) ; le texte riche est nettoyé comme un collage (balises de mise en forme simples, liens http, https, mailto, tel ; aucun script ni style). Les zones fixes de la page d’accueil sont protégées : l’IA ne peut changer que textes et médias.
- **Accès** : le serveur n’écoute que sur `127.0.0.1` (port 39217 par défaut, modifiable) et exige un jeton aléatoire. Les pages web d’autres sites sont refusées (en-têtes `Host` et `Origin` contrôlés). Le jeton est rangé dans le dossier utilisateur du poste (`assistant-ia.json`), jamais dans le dossier de projet ; « Nouveau jeton » le remplace.
- Le serveur est **désactivé par défaut**.

## Technique

- `src/main/mcp/tools.ts` : outils (SDK MCP officiel `@modelcontextprotocol/server` v2, schémas zod).
- `src/main/mcp/blocks.ts` : contrôle et normalisation des blocs reçus, catalogue des blocs pour l’IA.
- `src/main/mcp/server.ts` : serveur HTTP local (Streamable HTTP), jeton, contrôle `Host`/`Origin`.
- `src/main/mcp/controller.ts` : réglages du poste, démarrage, blocs de configuration affichés à l’utilisateur.
- `resources/mcp-bridge.cjs` : passerelle stdio → HTTP pour Claude Desktop. Lancée par l’exécutable de l’éditeur en mode Node (`ELECTRON_RUN_AS_NODE=1`) : rien d’autre à installer. Copiée à côté de l’application par l’installeur (`extraResources`).
- Protocole : révision MCP **2026-07-28** (sans état) et clients des révisions 2025 (poignée de main `initialize`), en HTTP comme par la passerelle.
- Tests : `tests/mcp.test.ts` (vrai client MCP en HTTP et par la passerelle, dans les deux révisions).

## À vérifier sous Windows

- La passerelle lancée par Claude Desktop avec l’exécutable installé (chemin avec accents et espaces).
- La fenêtre d’accord quand l’éditeur est en arrière-plan (clignotement dans la barre des tâches).
