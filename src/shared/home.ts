// Page d'accueil (B10) : zones fixes dont seuls les médias et les textes sont modifiables
// (hypothèse H3 : la structure reste celle du site). La page d'accueil est une page ordinaire
// marquée `home`, composée de blocs existants : rendu, médias et publication passent par le même chemin.

import type { Block, Page } from './model'
import { newId } from './util'

export const HOME_ZONES: Record<string, { label: string; help: string }> = {
  bandeau: { label: 'Bandeau', help: 'Grande image ou vidéo en haut de la page, avec son titre, un court texte et un bouton.' },
  'mises-en-avant': { label: 'Mises en avant', help: 'Trois encarts vers les rubriques ou actualités à mettre en valeur.' },
  medias: { label: 'Photos et vidéos', help: 'Carrousel de photos et de vidéos YouTube ou Vimeo.' }
}

const b = () => newId('b')

function card(n: number): Block {
  return {
    id: b(),
    type: 'section',
    props: {},
    children: [
      { id: b(), type: 'image', props: { mediaId: '', align: 'full', format: 'vignette' } },
      { id: b(), type: 'heading', props: { level: 3, text: `Encart ${n}` } },
      { id: b(), type: 'richtext', props: { html: '<p></p>' } },
      { id: b(), type: 'cta', props: { label: '', href: '', style: 'secondary' } }
    ]
  }
}

/** Blocs de la page d'accueil, dans l'ordre des zones du site. */
export function createHomeBlocks(): Block[] {
  return [
    {
      id: b(),
      type: 'section',
      props: { zone: 'bandeau' },
      children: [
        { id: b(), type: 'carousel', props: { items: [], autoplay: true, interval: 6, format: 'bandeau' } },
        { id: b(), type: 'heading', props: { level: 2, text: '' } },
        { id: b(), type: 'richtext', props: { html: '<p></p>' } },
        { id: b(), type: 'cta', props: { label: '', href: '', style: 'primary' } }
      ]
    },
    {
      id: b(),
      type: 'section',
      props: { zone: 'mises-en-avant' },
      children: [
        { id: b(), type: 'heading', props: { level: 2, text: 'À la une' } },
        { id: b(), type: 'columns', props: { count: 3 }, children: [card(1), card(2), card(3)] }
      ]
    },
    {
      id: b(),
      type: 'section',
      props: { zone: 'medias' },
      children: [
        { id: b(), type: 'heading', props: { level: 2, text: 'En images' } },
        { id: b(), type: 'carousel', props: { items: [], autoplay: false, interval: 5, format: 'galerie' } }
      ]
    }
  ]
}

export function newHomePage(locale: string): Page {
  const now = new Date().toISOString()
  return {
    id: newId('c'),
    type: 'page',
    home: true,
    title: 'Accueil',
    slug: 'accueil',
    locale,
    translations: {},
    status: 'draft',
    seo: {},
    createdAt: now,
    updatedAt: now,
    blocks: createHomeBlocks()
  }
}

export function isHome(c: { type: string; home?: boolean }): boolean {
  return c.type === 'page' && !!c.home
}
