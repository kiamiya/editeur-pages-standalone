# Lot 2 : formulaires, sections et page d’accueil

Besoins B07, B05 et B10. Ce document sert aussi de spécification pour la personne qui intègre le site cible.

## Formulaires (B07)

**Dans l’éditeur.** Écran « Formulaires » : nom, identifiant, adresse e-mail destinataire, adresse de traitement fournie par le site, libellé du bouton, message de confirmation, délai minimal de saisie, champs (texte court, texte long, e-mail, téléphone, liste de choix, cases à cocher ; une case sans choix sert de case unique, par exemple un consentement). Pas de pièce jointe. Le bloc « Formulaire » insère un formulaire dans une page, une actualité ou un événement. Les définitions sont stockées dans `formulaires.json` du dossier de projet ; aucune réponse n’est reçue, stockée ni exportée par l’éditeur.

**Contrôles avant publication.** Adresse destinataire valide, adresse de traitement en `https://` (ou relative au site), au moins un champ, libellés présents (accessibilité), noms techniques uniques, listes avec au moins un choix.

**HTML publié** (`src/shared/forms.ts`, `renderForm`) :

```html
<form class="ed-form" id="ed-form-contact" action="https://site/traitement" method="post" accept-charset="UTF-8"
      data-ed-form="contact" data-min-delay="3" data-confirmation="Merci…">
  <input type="hidden" name="_ed_form" value="contact">     <!-- identifiant du formulaire -->
  <input type="hidden" name="_ed_t" value="">               <!-- horodatage posé au chargement (ms) -->
  <div class="ed-form__hp" aria-hidden="true">…<input name="_ed_site" tabindex="-1"></div>  <!-- champ piège -->
  <p class="ed-form__field"><label for="…">Nom <span aria-hidden="true">*</span></label><input name="nom" required></p>
  …
  <p class="ed-form__actions"><button type="submit" class="ed-btn ed-btn--primary">Envoyer</button></p>
  <p class="ed-form__status" role="status" aria-live="polite" hidden></p>
</form>
```

Les cases d’un groupe sont envoyées sous le nom `champ[]`.

**Ce que le traitement du site doit faire :**

1. Rejeter (en répondant comme si l’envoi avait réussi) tout envoi dont `_ed_site` n’est pas vide.
2. Si `_ed_t` est renseigné, rejeter un envoi arrivé moins de `data-min-delay` secondes après.
3. Retrouver la définition par `_ed_form`, contrôler les champs obligatoires, envoyer le message à l’adresse destinataire.
4. Répondre en 2xx. Le script des blocs (`RUNTIME_JS`) envoie le formulaire sans quitter la page (`Accept: application/json`) et affiche le message de confirmation ; sans script, le formulaire est posté normalement et le site affiche sa propre page de confirmation.

**Adresse destinataire.** Elle n’est jamais écrite dans la page, pour la protéger des robots collecteurs. Le site la reçoit :

- en sortie « blocs » : le bloc `form` contient `props.form` avec la définition complète (`recipient`, `fields`, etc.) ;
- sinon, par l’export « Exporter la définition (.json) » de l’écran Formulaires (`format: editeur-pages/formulaire`), à remettre une fois à la personne qui configure le traitement.

[Hypothèse] Formulaire natif d’une extension WordPress (Contact Form 7, Gravity Forms…) non créé automatiquement : le `<form>` HTML poste vers l’adresse de traitement indiquée. À revoir selon l’extension retenue par le client.

## Nouvelle section et menu (B05)

Une section est une rubrique du site : une page de premier niveau, avec ou sans sous-pages, ajoutée au menu de navigation (hypothèse H2).

**Dans l’éditeur.** Écran « Sections et menu » : création d’une section et de ses sous-pages en une fois, arborescence des pages, case « Dans le menu », libellé de menu, ordre (flèches), ajout d’une sous-page. Le panneau latéral d’une page reprend la page parente (sans boucle possible), la case et le libellé. Les pages gardent `menu: { show, label, order }`.

**Envoi au site.** Bouton « Mettre à jour le menu du site » : seules les pages publiées y figurent ; une page affichée dont la parente est masquée remonte sous l’ancêtre affiché le plus proche.

| Connecteur | Menu | Avec chaque page |
| --- | --- | --- |
| WordPress | Menu choisi dans l’écran (`/wp/v2/menu-items`). Entrées ajoutées ou mises à jour ; entrées vers une page gérée par l’éditeur mais retirée du menu supprimées ; liens ajoutés à la main conservés. Demande le droit de gérer les menus. | `menu_order` |
| REST générique | `menuRoute` (ex. `PUT /api/menu`) reçoit `{ items: [{ id, label, url, children }] }` | champs `inMenu`, `menuLabel`, `menuOrder` dans `fieldMap` |
| Export statique | `menu.json` et `menu.html` (fragment `<nav class="ed-menu">`) à la racine, à inclure par le gabarit | — |

## Page d’accueil (B10)

Bouton « Page d’accueil » dans la liste des pages (une par langue). Zones fixes, seuls médias et textes se modifient (hypothèse H3) :

| Zone | Contenu | HTML |
| --- | --- | --- |
| Bandeau | Images ou vidéos YouTube / Vimeo (format « bandeau » 1920×640), titre, texte, bouton facultatif | `<section class="ed-section ed-home-bandeau" data-zone="bandeau">` |
| Mises en avant | Trois encarts : image (format « vignette »), titre, texte, bouton facultatif | `<section class="ed-section ed-home-mises-en-avant" …>` |
| Photos et vidéos | Carrousel | `<section class="ed-section ed-home-medias" …>` |

Un bouton sans libellé n’est pas affiché. La page d’accueil est une page ordinaire marquée `home` : aperçu, versions, publication et médias suivent le chemin habituel. À la publication, WordPress la désigne comme page d’accueil statique (`/wp/v2/settings`, droit « gérer les options » ; sans ce droit la publication réussit et l’utilisateur est prévenu) ; le REST générique reçoit `isHome` ; l’export statique l’écrit dans `index.html` à la racine. Une copie de la page d’accueil devient une page ordinaire.
