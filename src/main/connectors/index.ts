import type { SiteConfig } from '@shared/model'
import type { Connector, ConnectorContext, OutgoingContent } from './types'
import { WordPressConnector, type WordPressSettings } from './wordpress'
import { RestConnector, type RestSettings } from './rest'
import { StaticConnector, type SftpLike, type StaticSettings } from './static'

export interface ConnectorDeps {
  ctx: ConnectorContext
  secret: string | undefined
  wrap: (out: OutgoingContent) => Promise<string>
  sftpFactory?: () => Promise<SftpLike>
}

export function createConnector(site: SiteConfig, deps: ConnectorDeps): Connector {
  switch (site.connector) {
    case 'wordpress':
      return new WordPressConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<WordPressSettings>) } as WordPressSettings, deps.secret ?? '', deps.ctx)
    case 'rest':
      return new RestConnector({ baseUrl: site.baseUrl, ...(site.settings as Partial<RestSettings>) } as RestSettings, deps.secret ?? '', deps.ctx)
    case 'static':
      return new StaticConnector({ publicBaseUrl: site.baseUrl, ...(site.settings as Partial<StaticSettings>) } as StaticSettings, deps.secret, deps.ctx, deps.wrap, deps.sftpFactory)
  }
}

export const CONNECTOR_LABELS: Record<SiteConfig['connector'], string> = {
  wordpress: 'WordPress',
  rest: 'API REST générique',
  static: 'Export statique (dossier / SFTP)'
}
