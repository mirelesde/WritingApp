import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrateUserData } from './migrateData'

let appData: string
const put = (file: string, text: string): void => {
  mkdirSync(dirname(join(appData, file)), { recursive: true })
  writeFileSync(join(appData, file), text)
}
const read = (file: string): string => readFileSync(join(appData, file), 'utf8')
const migrate = (folder = 'WritingApp'): void =>
  migrateUserData(appData, join(appData, folder), 'WritingApp')

beforeEach(() => (appData = mkdtempSync(join(tmpdir(), 'wa-migrate-'))))
afterEach(() => rmSync(appData, { recursive: true, force: true }))

describe('migrateUserData', () => {
  it('copies settings and themes, keeping the old folder', () => {
    put('@writingapp/desktop/settings.json', 'old')
    put('@writingapp/desktop/themes/a.json', 'theme')
    migrate()
    expect(read('WritingApp/settings.json')).toBe('old')
    expect(read('WritingApp/themes/a.json')).toBe('theme')
    expect(read('@writingapp/desktop/settings.json')).toBe('old')
  })

  it('never overwrites settings already in the new folder', () => {
    put('@writingapp/desktop/settings.json', 'old')
    put('WritingApp/settings.json', 'new')
    migrate()
    expect(read('WritingApp/settings.json')).toBe('new')
  })

  it('leaves a folder chosen on the command line alone', () => {
    put('@writingapp/desktop/settings.json', 'old')
    migrate('elsewhere')
    expect(() => read('elsewhere/settings.json')).toThrow()
  })
})
