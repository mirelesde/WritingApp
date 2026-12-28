import { copyFileSync, cpSync, existsSync } from 'fs'
import { basename, join } from 'path'

/**
 * Where earlier builds kept their data, newest first: the app was called
 * WritingApp, and up to 0.0.0 used its package's name.
 */
const EARLIER = ['WritingApp', join('@writingapp', 'desktop')]

/** Belongs to one running copy of an app, so it is never carried over. */
const PRIVATE = /^(Singleton|journal$)/

/** Copies an earlier build's data to this app's folder, once. The old folder is left as it was. */
export function migrateUserData(appData: string, userData: string, name: string): void {
  // A data folder chosen on the command line (the tests do this) is left alone.
  if (userData !== join(appData, name)) return
  if (existsSync(join(userData, 'settings.json'))) return
  const old = EARLIER.map((folder) => join(appData, folder)).find((folder) => existsSync(join(folder, 'settings.json')))
  if (!old) return
  const settings = join(old, 'settings.json')
  try {
    cpSync(old, userData, {
      recursive: true,
      force: false,
      filter: (from) => from !== settings && !PRIVATE.test(basename(from))
    })
    // Last, so a copy cut short is taken up again at the next start.
    copyFileSync(settings, join(userData, 'settings.json'))
  } catch (error) {
    console.error('Could not copy the settings to their new folder', error)
  }
}
