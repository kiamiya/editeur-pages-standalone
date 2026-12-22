import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { EditorApi } from '@shared/api'

const inv = (ch: string) => (...a: unknown[]) => ipcRenderer.invoke(ch, ...a)

const api: EditorApi & { pathForFile(f: File): string; openExternal(url: string): Promise<void> } = {
  project: { current: inv('project:current'), create: inv('project:create'), open: inv('project:open'), saveConfig: inv('project:saveConfig') } as EditorApi['project'],
  contents: {
    list: inv('contents:list'), get: inv('contents:get'), save: inv('contents:save'), autosave: inv('contents:autosave'), remove: inv('contents:remove'), duplicate: inv('contents:duplicate'),
    versions: inv('contents:versions'), version: inv('contents:version'), restore: inv('contents:restore'), exportJson: inv('contents:exportJson'),
    importJson: inv('contents:importJson'), exportPdf: inv('contents:exportPdf'), exportHtml: inv('contents:exportHtml'), exportVersionHtml: inv('contents:exportVersionHtml'), exportIcs: inv('contents:exportIcs'), backup: inv('contents:backup')
  } as EditorApi['contents'],
  taxonomies: { list: inv('tax:list'), save: inv('tax:save'), remove: inv('tax:remove'), merge: inv('tax:merge') } as EditorApi['taxonomies'],
  media: {
    list: inv('media:list'), importDialog: inv('media:importDialog'), importPaths: inv('media:importPaths'), update: inv('media:update'),
    replace: inv('media:replace'), remove: inv('media:remove'),
    url: (m, format) => `edmedia://media/${m.id}?${format ? `f=${encodeURIComponent(format)}&` : ''}v=${m.sha256.slice(0, 8)}`
  } as EditorApi['media'],
  preview: { render: inv('preview:render'), captureTemplate: inv('preview:capture'), openNative: inv('preview:native') } as EditorApi['preview'],
  sites: { setSecret: inv('sites:setSecret'), deleteSecret: inv('sites:deleteSecret'), hasSecret: inv('sites:hasSecret'), test: inv('sites:test'), capabilities: inv('sites:capabilities'), listRemote: inv('sites:listRemote'), pull: inv('sites:pull') } as EditorApi['sites'],
  publish: { run: inv('publish:run'), unpublish: inv('publish:unpublish') } as EditorApi['publish'],
  importer: { discover: inv('importer:discover'), run: inv('importer:run') } as EditorApi['importer'],
  consent: { list: inv('consent:list'), forget: inv('consent:forget') } as EditorApi['consent'],
  pickPath: inv('dialog:pickPath') as EditorApi['pickPath'],
  forms: { list: inv('forms:list'), save: inv('forms:save'), remove: inv('forms:remove'), usage: inv('forms:usage'), exportJson: inv('forms:exportJson') } as EditorApi['forms'],
  menu: { siteMenus: inv('menu:siteMenus'), sync: inv('menu:sync') } as EditorApi['menu'],
  analytics: { account: inv('analytics:account'), importKey: inv('analytics:importKey'), deleteKey: inv('analytics:deleteKey'), test: inv('analytics:test'), applyTag: inv('analytics:applyTag'), saveWordPressPlugin: inv('analytics:saveWordPressPlugin'), readTags: inv('analytics:readTags'), report: inv('analytics:report') } as EditorApi['analytics'],
  mcp: { status: inv('mcp:status'), setEnabled: inv('mcp:setEnabled'), setPort: inv('mcp:setPort'), regenerateToken: inv('mcp:regenerateToken'), installDesktop: inv('mcp:installDesktop'), showDesktopConfig: inv('mcp:showDesktopConfig') } as EditorApi['mcp'],
  updates: { status: inv('update:status'), check: inv('update:check'), download: inv('update:download'), install: inv('update:install'), setAutoCheck: inv('update:setAutoCheck'), skip: inv('update:skip') } as EditorApi['updates'],
  on(channel, fn) {
    const listener = (_e: unknown, msg: string) => fn(msg)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  },
  pathForFile: (f) => webUtils.getPathForFile(f),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url)
}

contextBridge.exposeInMainWorld('api', api)
