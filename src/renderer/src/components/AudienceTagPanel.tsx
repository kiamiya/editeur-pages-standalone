// Balise de suivi Google Analytics : l'installer sur le site et lire celles qui s'y trouvent déjà.
// Export statique : posée par l'éditeur. WordPress : extension à téléverser. Autres : code à coller.
import { useState } from 'react'
import { audienceSnippet, normalizeMeasurementId, type AudienceTag, type FoundTags } from '@shared/audienceTag'
import { isAvailable, toolFor } from '@shared/catalog'
import type { ConnectorKind } from '@shared/model'
import { newId } from '@shared/util'
import { api, errorText, useApp } from '../state'

const WHERE: Partial<Record<ConnectorKind, string>> = {
  shopify: 'Shopify : Boutique en ligne › Thèmes › Modifier le code › theme.liquid, juste avant </head>.',
  webflow: 'Webflow : réglages du site › Custom code › Head code, puis republiez le site.',
  wix: 'Wix : Paramètres › Code personnalisé, emplacement « Head », sur toutes les pages.',
  joomla: 'Joomla : dans le fichier index.php du template du site, juste avant </head> (ou dans son champ « code d’en-tête », s’il en a un).',
  drupal: 'Drupal : dans le fichier html.html.twig du thème du site, juste avant </head>.'
}

export function AudienceTagPanel() {
  const { config, saveConfig, toast } = useApp()
  const site = config.sites.find((s) => s.id === config.activeSiteId) ?? config.sites.find((s) => isAvailable(s.connector))
  const saved = config.analytics?.tag
  const [tag, setTag] = useState<AudienceTag>(saved ?? { measurementId: '', consent: 'banner' })
  const [url, setUrl] = useState(site?.baseUrl ?? '')
  const [found, setFound] = useState<FoundTags | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const id = normalizeMeasurementId(tag.measurementId)
  const isStatic = site?.connector === 'static'
  const isWordPress = site?.connector === 'wordpress'
  const dirty = JSON.stringify(saved) !== JSON.stringify(id && { ...tag, measurementId: id })

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const store = async () => {
    const clean = { ...tag, measurementId: id! }
    await saveConfig({ ...config, analytics: { ...(config.analytics ?? { id: newId('ga'), propertyId: '' }), tag: clean } })
    setTag(clean)
  }
  const install = () =>
    run(async () => {
      await store()
      if (isStatic) {
        const r = await api.analytics.applyTag()
        toast(r.message, r.ok ? 'success' : 'error')
      } else if (isWordPress) {
        if (await api.analytics.saveWordPressPlugin()) toast('Extension enregistrée : téléversez-la dans WordPress.', 'success')
      } else {
        await navigator.clipboard.writeText(audienceSnippet({ ...tag, measurementId: id! }))
        toast('Code de la balise copié.', 'success')
      }
    })
  const uninstall = () => {
    if (!confirm(isStatic ? 'Retirer la balise de toutes les pages publiées ?' : 'Oublier cette balise ? Il faudra aussi la retirer du site lui-même.')) return
    void run(async () => {
      const a = config.analytics!
      await saveConfig({ ...config, analytics: a.propertyId ? { ...a, tag: undefined } : undefined })
      setTag({ measurementId: '', consent: 'banner' })
      if (!isStatic) return toast('Balise retirée du projet.', 'success')
      const r = await api.analytics.applyTag()
      toast(r.message, r.ok ? 'success' : 'error')
    })
  }
  const read = () =>
    run(async () => {
      const r = await api.analytics.readTags(url.trim())
      setError(r.ok ? '' : r.message)
      setFound(r.ok ? r.tags : null)
    })

  return (
    <div className="panel fields" id="balise-suivi">
      <h2>Balise de suivi</h2>
      <p className="muted" style={{ margin: 0 }}>
        La balise, placée sur les pages du site, envoie les visites à Google Analytics. Regardez d’abord si le site en a déjà une : avec deux balises identiques, chaque visite compte double.
      </p>

      <h3>Balises présentes sur le site</h3>
      <div className="row">
        <label className="grow">
          Page à lire
          <input value={url} placeholder="https://www.exemple.fr" onChange={(e) => setUrl(e.target.value)} />
        </label>
        <button disabled={busy || !url.trim()} onClick={read}>
          Lire les balises
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {found && <Found tags={found} mine={saved?.measurementId} />}

      <h3>Installer la balise</h3>
      <label>
        ID de mesure
        <input value={tag.measurementId} placeholder="G-XXXXXXXXXX" onChange={(e) => setTag({ ...tag, measurementId: e.target.value })} />
        {tag.measurementId.trim() && !id ? (
          <span className="issue">L’ID de mesure commence par « G- », par exemple G-AB12CD34EF.</span>
        ) : (
          <small className="muted">Google Analytics › Administration › Flux de données › votre site.</small>
        )}
      </label>
      <fieldset className="choices">
        <legend>Accord des visiteurs (cookies)</legend>
        <label className="inline">
          <input type="radio" name="consent" checked={tag.consent === 'banner'} onChange={() => setTag({ ...tag, consent: 'banner' })} /> Afficher un bandeau « Accepter / Refuser » : rien n’est envoyé à Google avant l’accord
        </label>
        <label className="inline">
          <input type="radio" name="consent" checked={tag.consent === 'site'} onChange={() => setTag({ ...tag, consent: 'site' })} /> Le site a déjà un bandeau cookies, compatible avec le « mode Consentement » de Google
        </label>
      </fieldset>
      {tag.consent === 'banner' && (
        <label>
          Page « politique de confidentialité » (recommandé)
          <input value={tag.privacyUrl ?? ''} placeholder="https://www.exemple.fr/confidentialite" onChange={(e) => setTag({ ...tag, privacyUrl: e.target.value.trim() || undefined })} />
        </label>
      )}

      {isStatic && <p className="small">L’éditeur pose la balise sur les pages déjà publiées et sur toutes les suivantes.</p>}
      {isWordPress && (
        <p className="small">
          L’éditeur prépare une petite extension. Dans WordPress : Extensions › Ajouter › Téléverser une extension, choisissez le fichier .zip, puis « Activer ». Après un changement d’ID ou de bandeau,
          recommencez et acceptez le remplacement.
        </p>
      )}
      {!isStatic && !isWordPress && (
        <p className="small">
          {site ? `${toolFor(site.connector).label} ne laisse pas l’éditeur modifier l’en-tête des pages : copiez le code et collez-le sur le site. ` : 'Aucun site branché : copiez le code et collez-le sur le site. '}
          {(site && WHERE[site.connector]) ?? 'À placer sur toutes les pages, juste avant </head>.'}
        </p>
      )}
      <div className="row">
        <button className="primary" disabled={!id || busy} onClick={install}>
          {isStatic ? (saved && !dirty ? 'Réinstaller la balise' : 'Installer la balise') : isWordPress ? 'Enregistrer l’extension WordPress…' : 'Copier le code de la balise'}
        </button>
        {saved && (
          <button className="link danger" disabled={busy} onClick={uninstall}>
            Retirer la balise
          </button>
        )}
      </div>
    </div>
  )
}

function Found({ tags, mine }: { tags: FoundTags; mine?: string }) {
  const none = !tags.ga4.length && !tags.gtm.length && !tags.ua.length && !tags.others.length
  if (none) return <p>Aucune balise de suivi trouvée sur cette page. Une balise chargée par un bandeau cookies peut rester invisible ici.</p>
  return (
    <ul className="found-tags">
      {tags.ga4.map((t) => (
        <li key={t}>
          Google Analytics 4 : <strong>{t}</strong>
          {tags.byEditor && t === mine ? ' (posée par l’éditeur)' : ' : le site est déjà mesuré, n’installez pas la même balise une deuxième fois.'}
        </li>
      ))}
      {tags.gtm.map((t) => (
        <li key={t}>
          Google Tag Manager : <strong>{t}</strong>
          {!tags.ga4.length && ' (il peut contenir une balise Google Analytics que l’éditeur ne voit pas)'}
        </li>
      ))}
      {tags.ua.map((t) => (
        <li key={t}>
          Universal Analytics : <strong>{t}</strong> (ancienne version, arrêtée par Google : à remplacer)
        </li>
      ))}
      {tags.others.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  )
}
