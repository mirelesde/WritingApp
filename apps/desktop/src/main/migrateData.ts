import { copyFileSync, cpSync, existsSync } from 'fs'
import { join } from 'path'

/**
 * Builds up to 0.0.0 kept their data under the package's name, `@writingapp/desktop`.
 * Copies it to the folder named after the app, once. The old folder is left as it was.
 */
export function migrateUserData(appData: string, userData: string, name: string): void {
  // A data folder chosen on the command line (the tests do this) is left alone.
  if (userData !== join(appData, name)) return
  const old = join(appData, '@writingapp', 'desktop')
  const settings = join(old, 'settings.json')
  if (existsSync(join(userData, 'settings.json')) || !existsSync(settings)) return
  try {
    cpSync(old, userData, { recursive: true, force: false, filter: (from) => from !== settings })
    // Last, so a copy cut short is taken up again at the next start.
    copyFileSync(settings, join(userData, 'settings.json'))
  } catch (error) {
    console.error('Could not copy the settings to their new folder', error)
  }
}
