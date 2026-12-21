import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import electronUpdater from 'electron-updater'
import { join } from 'node:path'
import { UpdateManager } from './updates'

/**
 * Mises à jour depuis les releases GitHub publiées du dépôt (voir `publish` dans electron-builder.yml).
 * Actives seulement dans l'application installée. Quand une version plus récente est publiée,
 * l'éditeur la propose ; elle n'est téléchargée puis installée qu'avec l'accord de l'utilisateur.
 * Écran « Configuration › Mises à jour » : version, vérification à la demande, réglage automatique.
 */
export function startAutoUpdate(getWindow: () => BrowserWindow | null): UpdateManager {
  const { autoUpdater } = electronUpdater
  const manager = new UpdateManager({
    updater: autoUpdater,
    currentVersion: app.getVersion(),
    packaged: app.isPackaged,
    settingsFile: join(app.getPath('userData'), 'mises-a-jour.json'),
    async ask(o) {
      const win = getWindow()
      const opts = { type: 'info' as const, noLink: true, ...o }
      const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      return r.response
    },
    notify(s) {
      const win = getWindow()
      if (win && !win.isDestroyed()) win.webContents.send('update', JSON.stringify(s))
    },
    progress(ratio) {
      const win = getWindow()
      if (win && !win.isDestroyed()) win.setProgressBar(ratio)
    }
  })

  ipcMain.handle('update:status', () => manager.getStatus())
  ipcMain.handle('update:check', () => manager.check(true))
  ipcMain.handle('update:download', () => manager.download())
  ipcMain.handle('update:install', () => manager.install())
  ipcMain.handle('update:setAutoCheck', (_e, on: boolean) => manager.setAutoCheck(Boolean(on)))
  ipcMain.handle('update:skip', (_e, v: string) => manager.skip(String(v)))

  if (!app.isPackaged) {
    void manager.init()
    return manager
  }
  // Laisser la fenêtre s'afficher avant la première vérification.
  setTimeout(() => void manager.init(), 5000)
  return manager
}
