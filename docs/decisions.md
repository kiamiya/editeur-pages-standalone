# Journal des décisions

Décisions prises par Kia pendant le cadrage et le lancement, le 17 décembre 2026. Les détails sont dans `docs/specs/`.

## Produit

| Sujet | Décision |
|---|---|
| Nature | Éditeur de pages **générique**, façon back-office WordPress, non lié à la technologie du site client |
| Forme | **Application de bureau Windows** (10 et 11), installée sur le poste de chaque utilisateur, sans serveur hébergé par le projet |
| Utilisateurs | **Aucun rôle ni circuit de validation** : chaque utilisateur peut tout faire ; les droits sont ceux de son compte sur le site cible |
| Rendu | Prévisualisation **fidèle** au site cible ; s'inspirer des modèles du marché et laisser le client choisir (HTML ou blocs, langues, connecteur) |
| Langues | Monolingue ou multilingue au choix de l'utilisateur |
| Versions | 10 dernières versions de chaque contenu, gardées en JSON ; **export de la dernière version en page HTML de relecture**, pas de toutes (Kia, 21/12) |
| Calendrier | Les deux sens : agenda public (événements) **et** calendrier éditorial interne |

## Technique

| Sujet | Décision |
|---|---|
| Stack | **Electron + React + TypeScript** (choisi par Kia le 17/12, plutôt que Tauri) |
| Connecteurs lot 1 | WordPress, API REST générique, export statique |
| Connecteurs lot 2 | Joomla, Drupal, CMS headless |
| Connecteurs lot 3 | Shopify, Wix (articles de blog seulement), Webflow. Squarespace : aucune API de publication, marqué indisponible (vérifié le 17/12) |
| Travail à plusieurs | Le **CMS du site cible est la référence commune** pour les brouillons partagés (brouillon distant + récupération). Pour le REST générique et l'export statique, partage par fichier **.json** |
| Configuration des outils | Un **panneau « Outils connectés »** où l’utilisateur branche et configure tous ses outils : WordPress, API REST, dossier et SFTP, puis Joomla, Drupal, headless, Shopify, Wix, Webflow, Squarespace. Les outils prévus se configurent déjà. Identifiants dans le coffre DPAPI du poste, jamais dans le projet (17/12) |
| Agenda sur WordPress | Pas d’extension imposée : The Events Calendar par son API, ou toute extension à type personnalisé exposé à l’API, réglable dans le panneau (17/12) |
| Assistant IA | **Serveur MCP intégré** pour brancher une IA (demande de Kia, 21/12). Choix validés par Kia le 21/12 : désactivé par défaut, local au poste avec jeton, l’IA rédige localement (versions gardées) mais **chaque publication demande l’accord de l’utilisateur** ; pas de suppression ni d’ajout de fichiers par l’IA |
| Google Analytics | L'éditeur **lit les statistiques** et **installe et lit les balises de suivi** (Kia, 22/12). Accès par clé de compte de service, permise par l'organisation (Kia, 22/12), rangée dans le coffre du poste. Hypothèse à confirmer : bandeau de consentement fourni avec la balise par défaut, sauf si le site a le sien |
| Programmation | Déléguée au CMS quand il sait le faire ; sinon publication **seulement si l'éditeur est ouvert** à l'heure prévue (accepté) |

## Contenus et données

| Sujet | Décision |
|---|---|
| Formulaires | Envoi par e-mail à une adresse définie ; **aucune réponse stockée ni exportée** par l'éditeur ; anti-robot invisible ; pas de pièce jointe |
| Médias | **20 Mo max** par fichier ; hébergement **hors projet** (sur le site cible) |
| Vidéos | YouTube et Vimeo seulement, **chargées au clic** (aucun cookie avant) |
| Lecture du site existant | Autorisation **demandée à l’utilisateur dans l’application la première fois qu’il demande de lire son site**, puis retenue pour ce site (révocable dans « Outils connectés ») ; un refus n’est pas retenu (précisé par Kia le 17/12, remplace « à chaque fois ») |
| Hors périmètre | Réception et stockage des réponses aux formulaires, RGPD de ces réponses, consentement cookies (sauf le bandeau de la balise de suivi, voir Google Analytics), redirections : à la charge du site |

## Organisation

- Dépôt `kiamiya/editeur-pages-standalone`, livraison par pull request. Rendu **public** par Kia le 17/12 ; les mises à jour automatiques lisent donc les releases sans jeton.
- Signature de l’installeur : question à trancher **au moment de la release client**, pas avant (17/12).
- Mises à jour : la CI publie les installeurs en release **brouillon** ; Kia publie la release pour la diffuser aux postes.
- Mises à jour dans l’éditeur (demande de Kia, 21/12) : quand une nouvelle version est publiée sur GitHub, l’éditeur **propose de remplacer** la version actuelle ; rien n’est téléchargé ni installé sans l’accord de l’utilisateur (installer, plus tard, ignorer cette version). Procédure de publication : `docs/mises-a-jour.md`.
- L'accès GitHub de Claude dans le cloud ne voit pas le compte `kiamiya`, et l'exécution à distance sur le PC de Kia est désactivée pour l'organisation : le code est livré en bundle Git avec un script PowerShell que Kia lance sur son poste (`gh` déjà connecté).
