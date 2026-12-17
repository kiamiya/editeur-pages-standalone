import { app, dialog, type BrowserWindow } from 'electron'
import electronUpdater from 'electron-updater'

const SIX_HEURES = 6 * 60 * 60 * 1000

/**
 * Mises à jour automatiques depuis les releases GitHub du dépôt (voir `publish` dans electron-builder.yml).
 * Actives seulement dans l'application installée. La mise à jour se télécharge en arrière-plan,
 * puis l'utilisateur choisit de redémarrer tout de suite ou à la prochaine fermeture.
 */
export function startAutoUpdate(getWindow: () => BrowserWindow | null): void {
  if (!app.isPackaged) return
  const { autoUpdater } = electronUpdater
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  let proposee = false

  autoUpdater.on('update-downloaded', async (info) => {
    if (proposee) return
    proposee = true
    const win = getWindow()
    const options = {
      type: 'info' as const,
      title: 'Mise à jour disponible',
      message: `La version ${info.version} de l’éditeur est prête.`,
      detail: 'Redémarrer maintenant pour l’installer ? Vos contenus sont enregistrés automatiquement. Sinon, elle s’installera à la prochaine fermeture.',
      buttons: ['Redémarrer maintenant', 'Plus tard'],
      defaultId: 0,
      cancelId: 1
    }
    const r = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    if (r.response === 0) autoUpdater.quitAndInstall()
  })

  // Hors ligne ou dépôt inaccessible : on réessaiera au prochain passage, sans gêner l'utilisateur.
  autoUpdater.on('error', (e) => console.warn('Mise à jour : ', e?.message ?? e))

  const verifier = () => autoUpdater.checkForUpdates().catch(() => undefined)
  void verifier()
  setInterval(verifier, SIX_HEURES).unref?.()
}
