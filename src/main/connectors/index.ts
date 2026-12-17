import type { SiteConfig } from '@shared/model'
import { AVAILABILITY_LABELS, toolFor } from '@shared/catalog'
import type { Connector, ConnectorContext, OutgoingContent } from './types'
import { ConnectorError } from './types'
import { WordPressConnector, type WordPressSettings } from './wordpress'
import { RestConnector, type RestSettings } from './rest'
import { StaticConnector, type SftpLike, type StaticSettings } from './static'
import { JoomlaConnector, type JoomlaSettings } from './joomla'
import { DrupalConnector, type DrupalSettings } from './drupal'
import { createHeadlessConnector, type HeadlessSettings } from './headless'
import { ShopifyConnector, type ShopifySettings } from './shopify'
import { WixConnector, type WixSettings } from './wix'
import { WebflowConnector, type WebflowSettings } from './webflow'

export interface ConnectorDeps {
  ctx: ConnectorContext
  secret: string | undefined
  wrap: (out: OutgoingContent) => Promise<string>
  sftpFactory?: () => Promise<SftpLike>
}

/**
 * Réglages de l'export statique : le dépôt SFTP n'est actif que si la case est cochée (ou, pour les anciens projets, si un serveur est renseigné) ;
 * le dépôt Git seulement si sa case est cochée.
 */
export function staticSettings(site: SiteConfig): StaticSettings {
  const st = site.settings as Partial<StaticSettings> & { sftpEnabled?: boolean; gitEnabled?: boolean }
  const sftpOn = st.sftpEnabled ?? !!st.sftp?.host
  const { sftpEnabled: _ignored, gitEnabled, ...rest } = st
  return { publicBaseUrl: site.baseUrl, ...rest, sftp: sftpOn && st.sftp?.host ? st.sftp : undefined, git: gitEnabled ? (st.git ?? {}) : undefined } as StaticSettings
}

export function createConnector(site: SiteConfig, deps: ConnectorDeps): Connector {
  switch (site.connector) {
    case 'wordpress':
      return new WordPressConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<WordPressSettings>) } as WordPressSettings, deps.secret ?? '', deps.ctx)
    case 'rest':
      return new RestConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<RestSettings>) } as RestSettings, deps.secret ?? '', deps.ctx)
    case 'static':
      return new StaticConnector(staticSettings(site), deps.secret, deps.ctx, deps.wrap, deps.sftpFactory)
    case 'joomla':
      return new JoomlaConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<JoomlaSettings>) } as JoomlaSettings, deps.secret ?? '', deps.ctx)
    case 'drupal':
      return new DrupalConnector({ auth: 'basic', baseUrl: site.baseUrl, ...(site.settings as Partial<DrupalSettings>) } as DrupalSettings, deps.secret ?? '', deps.ctx)
    case 'headless':
      return createHeadlessConnector({ platform: 'strapi', baseUrl: site.baseUrl, ...(site.settings as Partial<HeadlessSettings>) } as HeadlessSettings, deps.secret ?? '', deps.ctx)
    case 'shopify':
      return new ShopifyConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<ShopifySettings>) }, deps.secret ?? '', deps.ctx)
    case 'wix':
      return new WixConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<WixSettings>) } as WixSettings, deps.secret ?? '', deps.ctx)
    case 'webflow':
      return new WebflowConnector({ baseUrl: site.baseUrl, collections: {}, ...(site.settings as Partial<WebflowSettings>) } as WebflowSettings, deps.secret ?? '', deps.ctx)
    default: {
      const tool = toolFor(site.connector)
      if (tool.availability === 'indisponible') throw new ConnectorError(`${tool.label} : publication impossible. ${tool.description}`)
      throw new ConnectorError(
        `${tool.label} : connecteur ${AVAILABILITY_LABELS[tool.availability].toLowerCase()}. Votre configuration et vos identifiants sont enregistrés ; la publication sera possible dès qu’il sera livré.`
      )
    }
  }
}
