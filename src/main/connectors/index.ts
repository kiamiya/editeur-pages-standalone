import type { SiteConfig } from '@shared/model'
import { AVAILABILITY_LABELS, toolFor } from '@shared/catalog'
import type { Connector, ConnectorContext, OutgoingContent } from './types'
import { ConnectorError } from './types'
import { WordPressConnector, type WordPressSettings } from './wordpress'
import { RestConnector, type RestSettings } from './rest'
import { StaticConnector, type SftpLike, type StaticSettings } from './static'

export interface ConnectorDeps {
  ctx: ConnectorContext
  secret: string | undefined
  wrap: (out: OutgoingContent) => Promise<string>
  sftpFactory?: () => Promise<SftpLike>
}

/** Réglages de l'export statique : le dépôt SFTP n'est actif que si la case est cochée (ou, pour les anciens projets, si un serveur est renseigné). */
export function staticSettings(site: SiteConfig): StaticSettings {
  const st = site.settings as Partial<StaticSettings> & { sftpEnabled?: boolean }
  const sftpOn = st.sftpEnabled ?? !!st.sftp?.host
  const { sftpEnabled: _ignored, ...rest } = st
  return { publicBaseUrl: site.baseUrl, ...rest, sftp: sftpOn && st.sftp?.host ? st.sftp : undefined } as StaticSettings
}

export function createConnector(site: SiteConfig, deps: ConnectorDeps): Connector {
  switch (site.connector) {
    case 'wordpress':
      return new WordPressConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<WordPressSettings>) } as WordPressSettings, deps.secret ?? '', deps.ctx)
    case 'rest':
      return new RestConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<RestSettings>) } as RestSettings, deps.secret ?? '', deps.ctx)
    case 'static':
      return new StaticConnector(staticSettings(site), deps.secret, deps.ctx, deps.wrap, deps.sftpFactory)
    default: {
      const tool = toolFor(site.connector)
      throw new ConnectorError(
        `${tool.label} : connecteur ${AVAILABILITY_LABELS[tool.availability].toLowerCase()}. Votre configuration et vos identifiants sont enregistrés ; la publication sera possible dès qu’il sera livré.`
      )
    }
  }
}
