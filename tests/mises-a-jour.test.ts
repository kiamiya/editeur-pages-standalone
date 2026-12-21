import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { notesToText, UpdateManager, type AskOptions, type UpdaterLike } from '../src/main/updates'
import type { UpdateStatusDto } from '../src/shared/api'
import { tempDir } from './helpers'

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = true
  autoInstallOnAppQuit = false
  next: { version: string; releaseNotes?: unknown } | null = null
  downloads = 0
  installed = false
  async checkForUpdates() {
    this.emit('checking-for-update')
    if (this.next) this.emit('update-available', this.next)
    else this.emit('update-not-available', {})
    return null
  }
  async downloadUpdate() {
    this.downloads++
    this.emit('download-progress', { percent: 50 })
    this.emit('update-downloaded', this.next)
    return []
  }
  quitAndInstall() {
    this.installed = true
  }
}

async function setup(answers: number[], packaged = true) {
  const updater = new FakeUpdater()
  const asked: AskOptions[] = []
  const statuses: UpdateStatusDto[] = []
  const settingsFile = join(await tempDir('maj-'), 'mises-a-jour.json')
  const m = new UpdateManager({
    updater,
    currentVersion: '0.1.0',
    packaged,
    settingsFile,
    ask: async (o) => {
      asked.push(o)
      return answers.shift() ?? o.cancelId
    },
    notify: (s) => statuses.push(s)
  })
  return { m, updater, asked, statuses, settingsFile }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('Mises à jour de l’éditeur', () => {
  it('ne télécharge rien sans accord, propose la nouvelle version puis le redémarrage', async () => {
    const { m, updater, asked } = await setup([0, 0])
    updater.next = { version: '0.2.0', releaseNotes: '<ul><li>Bouton de mise à jour</li></ul>' }
    await m.init()
    expect(updater.autoDownload).toBe(false)
    await tick()
    await tick()
    expect(asked[0].message).toContain('0.2.0')
    expect(asked[0].message).toContain('0.1.0')
    expect(asked[0].detail).toContain('• Bouton de mise à jour')
    expect(asked[0].buttons).toEqual(['Installer la nouvelle version', 'Plus tard', 'Ignorer cette version'])
    expect(updater.downloads).toBe(1)
    expect(asked[1].buttons[0]).toBe('Redémarrer maintenant')
    expect(updater.installed).toBe(true)
    m.stop()
  })

  it('« Plus tard » : rien n’est téléchargé, l’écran garde la proposition', async () => {
    const { m, updater, asked } = await setup([1])
    updater.next = { version: '0.2.0' }
    await m.init()
    await tick()
    expect(asked).toHaveLength(1)
    expect(updater.downloads).toBe(0)
    expect(m.getStatus().state).toBe('available')
    // Pas de nouvelle fenêtre à la vérification automatique suivante de la même session.
    await (m as unknown as { check(manual: boolean): Promise<unknown> }).check(false)
    await tick()
    expect(asked).toHaveLength(1)
    // Depuis l'écran, l'utilisateur peut installer quand il veut.
    await m.download()
    expect(updater.downloads).toBe(1)
    m.stop()
  })

  it('« Ignorer cette version » est retenu sur le poste ; une vérification à la demande la repropose', async () => {
    const { m, updater, asked, settingsFile } = await setup([2, 1])
    updater.next = { version: '0.2.0' }
    await m.init()
    await tick()
    expect(JSON.parse(await readFile(settingsFile, 'utf8')).skipped).toBe('0.2.0')
    m.stop()

    const again = await setup([])
    const m2 = new UpdateManager({ updater: again.updater, currentVersion: '0.1.0', packaged: true, settingsFile, ask: async (o) => (again.asked.push(o), 1), notify: () => {} })
    again.updater.next = { version: '0.2.0' }
    await m2.init()
    await tick()
    expect(again.asked).toHaveLength(0)
    await m2.check(true)
    await tick()
    expect(again.asked).toHaveLength(1)
    m2.stop()
  })

  it('vérification automatique désactivable', async () => {
    const { m, updater, asked, settingsFile } = await setup([])
    await m.setAutoCheck(false)
    updater.next = { version: '0.2.0' }
    await m.init()
    await tick()
    expect(asked).toHaveLength(0)
    expect(JSON.parse(await readFile(settingsFile, 'utf8')).autoCheck).toBe(false)
    m.stop()
  })

  it('à jour, et désactivé en développement', async () => {
    const { m } = await setup([])
    await m.init()
    await tick()
    expect(m.getStatus().state).toBe('up-to-date')
    m.stop()
    const dev = await setup([], false)
    await dev.m.init()
    expect(dev.m.getStatus().state).toBe('disabled')
    expect(dev.updater.listenerCount('update-available')).toBe(0)
  })

  it('notes de version GitHub lisibles', () => {
    expect(notesToText('<h2>Nouveautés</h2><p>Export &amp; mises à jour</p>')).toBe('Nouveautés\nExport & mises à jour')
    expect(notesToText([{ version: '0.2.0', note: 'Correctif' }])).toBe('Correctif')
  })
})
