# Besoins du client (source)

Source : `docs/sources/Prif-Refonte site web-Listing URL 101226.xlsx`, onglet **« Besoins éditos » uniquement**.
Consigne de Kia : ignorer le premier onglet (« Feuil1 », listing d'URL du site actuel). Ce listing peut seulement servir de liste d'adresses pour la reprise du site existant, si le client l'autorise.

L'onglet contient 15 tâches avec une priorité, sans détail technique. Les références B01 à B15 suivent l'ordre des lignes et sont reprises dans le cahier des charges.

| Réf. | Tâche (formulation client) | Priorité | Lot | État V1 |
|---|---|---|---|---|
| B01 | Créer et éditer des catégories d'actualités | Forte | 1 | Fait |
| B02 | Intégrer des vidéos | Forte | 1 | Fait (YouTube / Vimeo, chargement au clic) |
| B03 | Intégrer des photos | Forte | 1 | Fait |
| B04 | Importer / exporter des documents | Forte | 1 | Fait (20 Mo max, export PDF/HTML, sauvegarde) |
| B05 | Ajouter une nouvelle section | Moyenne | 2 | Fait (branche `feat/lot2-formulaires-sections`) : écran « Sections et menu », menu WordPress, REST et statique |
| B06 | Rédiger des articles | Forte | 1 | Fait |
| B07 | Ajouter / éditer des formulaires | Moyenne | 2 | Fait (branche `feat/lot2-formulaires-sections`) : écran « Formulaires » et bloc « Formulaire », anti-robot invisible |
| B08 | Ajouter / éditer un calendrier | Forte | 1 | Fait (agenda public + calendrier éditorial) |
| B09 | Outil de mise en forme flexible (gras, taille de police, placement des images) | Forte | 1 | Fait |
| B10 | Modifier les images et vidéos de la page d'accueil | Faible | 2 | Fait (branche `feat/lot2-formulaires-sections`) : page d’accueil à zones fixes (hypothèse H3) |
| B11 | Définir les formats des multimédias pour uniformiser (ex. tous les logos à la même taille) | Forte | 1 | Fait |
| B12 | Partage d'une actualité sur les réseaux sociaux et par mail | Faible | 2 | Fait (bloc « Partage » LinkedIn, Facebook, X, e-mail ; balises Open Graph complétées) |
| B13 | Filtres dans les actualités (date, catégorie) | Moyenne | 2 | Fait (date, catégories et tags envoyés au CMS ; page « Actualités » filtrable pour l'export statique) |
| B14 | Tags et mots-clés sur les articles / actualités | Moyenne | 2 | Fait en avance (tags, mots-clés SEO, fusion des doublons) |
| B15 | Widgets d'édition : texte, icône, galerie et carrousel photo/vidéo, vidéos YouTube | Forte | 1 | Fait |
