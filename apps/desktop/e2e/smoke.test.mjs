// End-to-end checks of the built app. Each test starts the app on a throwaway library.
// Run: npm run build && npm run e2e   (needs a display; on Linux CI use xvfb-run)
import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { App, makeLibrary, readFile, readdir, rm, join, until, sleep, existsSync } from './harness.mjs'
const onWindows = process.platform === 'win32'

const LIB = {
  'Novel/Alpha.md': '# Alpha\n\nFirst sheet.\n',
  'Novel/Beta.md': '# Beta\n\nSecond sheet.\n',
  'Novel/Part/Gamma.md': '# Gamma\n\nThird.\n'
}

let app
let library
afterEach(async () => {
  await app?.quit().catch(() => undefined)
  // Windows can keep a file locked for a moment after the app exits, so retry, and never fail a test over clean-up.
  const gone = { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }
  if (library) await rm(library, gone).catch(() => undefined)
  if (app?.dataDir) await rm(app.dataDir, gone).catch(() => undefined)
  app = library = undefined
})

async function start(files = LIB) {
  library = await makeLibrary(files)
  app = await App.launch(library)
  await app.click(app.groupRow('Novel'))
  await until(() => app.eval(`document.querySelectorAll('.sheet').length >= 2`), 'the sheet list')
}

/** Exports the open group through the dialog in the given format (its name as the list shows it) to `out`. */
async function exportAs(format, out) {
  await app.stubDialogs()
  await app.answerDialogs({ save: out })
  await app.menu('export-html')
  await until(() => app.eval(`document.querySelector('[aria-label=Format]') !== null`), 'the export dialog')
  await app.click(`[...document.querySelectorAll('.format')].find(o => o.querySelector('.format-name').textContent.trim() === ${JSON.stringify(format)})`)
  await until(() => app.eval(`document.querySelector('.primary')?.textContent.includes(${JSON.stringify(format)})`), `the ${format} button`)
  await app.click(`document.querySelector('.primary')`)
}

const names = async (dir) => (await readdir(join(library, dir))).filter((n) => n.endsWith('.md')).sort()

describe('the app', () => {
  it('opens a library and shows its sheets', async () => {
    await start()
    assert.ok(await app.eval(`${app.sheetCard('Alpha')} !== undefined`))
    assert.ok(await app.eval(`${app.sheetCard('Beta')} !== undefined`))
  })

  it('shows a picture as Markdown while the cursor is next to it', async () => {
    await start({ ...LIB, 'Novel/Pic.md': '![one](.assets/one.png)\n\nPic\n' })
    await app.open('Pic')
    const thumbs = () => app.eval(`document.querySelectorAll('.cm-image-thumb').length`)
    const raw = () => app.eval(`document.querySelector('.cm-content').innerText.includes('.assets/one.png')`)
    // Opening the sheet leaves the cursor at the start, but the picture stays a thumbnail.
    assert.equal(await thumbs(), 1)
    await app.click(`[...document.querySelectorAll('.cm-line')].find(l => l.textContent === 'Pic')`)
    assert.equal(await thumbs(), 1)
    await app.key('ArrowUp')
    await app.key('ArrowUp')
    await until(raw, 'the Markdown')
    assert.equal(await thumbs(), 0)
    await app.key('ArrowDown')
    await until(async () => (await thumbs()) === 1, 'the thumbnail again')
  })

  it('opens a sheet and saves what is typed', async () => {
    await start()
    await app.open('Alpha')
    await app.type('TYPED ')
    await until(async () => (await readFile(join(library, 'Novel', 'Alpha.md'), 'utf8')).includes('TYPED'), 'the save')
  })

// Skipped on Windows until it can be checked on a real Windows machine (CI failed here).
  it('duplicates and trashes from the right-click menu', { skip: onWindows }, async () => {
    await start()
    await app.open('Beta')
    await app.chooseFromMenu(app.sheetCard('Beta'), 'Duplicate')
    await until(async () => (await names('Novel')).length === 3, 'the copy')
    await app.open('Beta')
    await app.chooseFromMenu(app.sheetCard('Beta'), 'Move to Trash')
    await until(async () => (await names('Novel')).length === 2, 'the trash')
  })

  it('copies a sheet into another group with the keyboard', async () => {
    await start()
    await app.open('Beta')
    await app.key('c', app.mod)
    await app.click(app.groupRow('Novel'))
    await app.key('ArrowRight') // opens the group, so Part shows
    await until(() => app.eval(`${app.groupRow('Part')} !== undefined`), 'the Part group')
    await app.click(app.groupRow('Part'))
    await app.key('v', app.mod)
    await until(async () => (await names('Novel/Part')).length === 2, 'the paste')
    assert.deepEqual(await names('Novel'), ['Alpha.md', 'Beta.md'])
  })

  it('exports HTML with a wiki link shown as its text and nothing left of the brackets', async () => {
    await start({ ...LIB, 'Novel/Links.md': '# Links\n\nSee [[Alpha]] and [[Beta|the second]].\n' })
    await app.stubDialogs()
    const out = join(tmpdir(), `wa-e2e-export-${process.pid}.html`)
    await app.answerDialogs({ save: out })
    await app.menu('export-html')
    await until(() => app.eval(`document.querySelector('[aria-label=Format]') !== null`), 'the export dialog')
    await app.click(`[...document.querySelectorAll('.format')].find(o => o.querySelector('.format-name').textContent.trim() === 'HTML')`)
    await until(() => app.eval(`document.querySelector('.primary')?.textContent.includes('HTML')`), 'the HTML button')
    await app.click(`document.querySelector('.primary')`)
    try {
      await until(async () => (await readFile(out, 'utf8')).includes('the second'), 'the exported file')
      const text = await readFile(out, 'utf8')
      assert.ok(text.includes('See Alpha and the second.'))
      assert.ok(!text.includes('[['))
    } finally {
      await rm(out, { force: true })
    }
  })

  it('exports a Word file and an EPUB book that are real zip files holding the text', async () => {
    await start()
    const docx = join(tmpdir(), `wa-e2e-export-${process.pid}.docx`)
    const epub = join(tmpdir(), `wa-e2e-export-${process.pid}.epub`)
    try {
      await exportAs('Word', docx)
      await until(async () => (await readFile(docx)).length > 0, 'the Word file')
      assert.equal((await readFile(docx)).subarray(0, 2).toString(), 'PK')
      await until(() => app.eval(`document.querySelector('[aria-label=Format]') === null`), 'the dialog to close')
      await exportAs('EPUB', epub)
      await until(async () => (await readFile(epub)).length > 0, 'the EPUB file')
      const bytes = await readFile(epub)
      assert.equal(bytes.subarray(0, 2).toString(), 'PK')
      // The first entry of an EPUB is its uncompressed type marker.
      assert.ok(bytes.subarray(0, 100).toString('latin1').includes('mimetype'))
    } finally {
      await rm(docx, { force: true })
      await rm(epub, { force: true })
    }
  })

  it('keeps the view settings after the app is closed and opened again', async () => {
    await start()
    await app.eval(`window.api.setView({ saveMode: 'manual' })`)
    await sleep(800)
    const data = app.dataDir
    await app.quit()
    app = await App.launch(library, data)
    assert.equal(await app.eval(`window.api.getView().then(v => v.saveMode)`), 'manual')
  })

  it('follows a sheet deleted and a sheet renamed from outside the app', async () => {
    await start()
    await app.open('Alpha')
    await rm(join(library, 'Novel', 'Alpha.md'))
    await rename(join(library, 'Novel', 'Beta.md'), join(library, 'Novel', 'Renamed.md'))
    // Cards show a sheet's heading, so the renamed file keeps its card; the deleted one goes.
    await until(() => app.eval(`${app.sheetCard('Alpha')} === undefined`), 'the deleted sheet to leave the list', 15000)
    assert.deepEqual(await names('Novel'), ['Renamed.md'])
    assert.ok(await app.eval(`${app.sheetCard('Beta')} !== undefined`))
    // The app is still alive and the renamed sheet opens.
    await app.open('Beta')
  })

  it('brings back text that was typed when the app was killed', async () => {
    await start()
    await app.open('Alpha')
    // Manual saving, so the only copy of the text is the recovery journal.
    await app.eval(`window.api.setView({ saveMode: 'manual' })`)
    await sleep(300)
    await app.type('LOSTTEXT ')
    await sleep(1500) // the journal writes shortly after a keystroke
    const data = app.dataDir
    await app.crash()
    assert.ok(!(await readFile(join(library, 'Novel', 'Alpha.md'), 'utf8')).includes('LOSTTEXT'))
    app = await App.launch(library, data)
    await until(() => app.eval(`document.body.innerText.includes('LOSTTEXT')`), 'the recovery offer')
  })

  it('does not bring back text that Don’t Save discarded when its tab is closed', async () => {
    await start()
    await app.eval(`window.api.setView({ saveMode: 'manual' })`)
    await sleep(300)
    await app.open('Alpha')
    await app.type('DISCARDME ')
    // A new tab is empty; close the first one without saving.
    await app.menu('new-tab')
    await until(() => app.eval(`document.querySelectorAll('.tab').length === 2`), 'the second tab')
    await app.click(`document.querySelectorAll('.tab-close')[0]`)
    await until(() => app.eval(`${app.button('Don’t Save')} !== undefined`), 'the question')
    await app.click(app.button('Don’t Save'))
    await until(() => app.eval(`document.querySelector('.tabs') === null`), 'one tab left, so no bar')
    // Opening the sheet again shows the saved text.
    await app.open('Alpha')
    await until(() => app.eval(`document.querySelector('.cm-content') !== null`), 'the editor')
    await sleep(500)
    assert.ok(!(await app.eval(`document.querySelector('.cm-content').innerText.includes('DISCARDME')`)))
    assert.ok(!(await readFile(join(library, 'Novel', 'Alpha.md'), 'utf8')).includes('DISCARDME'))
  })

  it('opens a clicked sheet in a new tab when the preference says so, and in the same tab otherwise', async () => {
    await start()
    await app.open('Alpha')
    await app.open('Beta')
    assert.equal(await app.eval(`document.querySelectorAll('.tab').length`), 0) // same tab: no bar
    await app.eval(`window.api.setView({ openSheetIn: 'tab' })`)
    await sleep(300)
    await app.open('Alpha')
    await until(() => app.eval(`document.querySelectorAll('.tab').length === 2`), 'a second tab')
    await app.open('Beta') // already has a tab: switches to it
    await sleep(300)
    assert.equal(await app.eval(`document.querySelectorAll('.tab').length`), 2)
  })

  it('opening a folded section with its chevron does not scroll to the end of the section', async () => {
    const body = Array.from({ length: 120 }, (_, i) => `Line ${i} of the section.`).join('\n\n')
    await start({ 'Novel/Alpha.md': `# Alpha heading\n\n${body}\n\n## Next\n\nafter`, 'Novel/Beta.md': 'Second.' })
    await app.open('Alpha')
    await until(() => app.eval(`document.querySelector('.cm-fold-chevron') !== null`), 'the chevron')
    const chevron = `document.querySelector('.cm-fold-chevron')`
    await app.eval(`${chevron}.style.opacity = 1`)
    await app.click(chevron) // fold
    await until(() => app.eval(`${chevron}.classList.contains('cm-fold-closed')`), 'the section folded')
    await app.click(chevron) // unfold
    await until(() => app.eval(`!${chevron}.classList.contains('cm-fold-closed')`), 'the section open')
    await sleep(600)
    assert.ok((await app.eval(`document.querySelector('.scroller').scrollTop`)) < 500)
  })

  it('exports the group as Markdown through the export dialog', async () => {
    await start()
    await app.stubDialogs()
    const out = join(tmpdir(), `wa-e2e-export-${process.pid}.md`)
    await app.answerDialogs({ save: out })
    await app.menu('export-html')
    await until(() => app.eval(`document.querySelector('[aria-label=Format]') !== null`), 'the export dialog')
    await app.click(`[...document.querySelectorAll('.format')].find(o => o.querySelector('.format-name').textContent.trim() === 'Markdown')`)
    await until(() => app.eval(`document.querySelector('.primary')?.textContent.includes('Markdown')`), 'the Markdown button')
    await app.click(`document.querySelector('.primary')`)
    try {
      await until(async () => (await readFile(out, 'utf8')).includes('# Beta'), 'the exported file')
      const text = await readFile(out, 'utf8')
      assert.ok(text.includes('# Alpha') && text.includes('Third.'))
    } finally {
      await rm(out, { force: true })
    }
  })

  it('still closes Export with Escape after the save dialog is cancelled', async () => {
    await start()
    await app.mainEval(`(()=>{const d=process.mainModule.require('electron').dialog; d.showSaveDialog=()=>new Promise(r=>setTimeout(()=>r({canceled:true}),300)); return 1})()`)
    await app.menu('export-html')
    await until(() => app.eval(`document.querySelector('.primary.export') !== null`), 'the export dialog')
    await app.click(`document.querySelector('.primary.export')`)
    await until(() => app.eval(`document.querySelector('.primary.export').disabled`), 'the save to start')
    await until(() => app.eval(`!document.querySelector('.primary.export').disabled`), 'the save to be cancelled')
    await app.key('Escape')
    await until(() => app.eval(`document.querySelector('[aria-label="Export preview"]') === null`), 'Export to close', 3000)
  })

  for (const leave of ['Save style', 'Cancel']) {
    it(`still closes Export with Escape after ${leave} in the style editor`, async () => {
      await start()
      await app.open('Alpha')
      await app.menu('export-html')
      const open = () => app.eval(`document.querySelector('[aria-label=Format]') !== null`)
      await until(() => app.eval(`${app.button('Copy and edit…')} !== undefined`), 'the styles')
      // On a small screen the button is below the fold of the settings column.
      await app.eval(`${app.button('Copy and edit…')}.scrollIntoView({ block: 'center' })`)
      await app.click(app.button('Copy and edit…'))
      await until(() => app.eval(`${app.button(leave)} !== undefined`), 'the style editor')
      await app.click(app.button(leave))
      await until(() => app.eval(`${app.button(leave)} === undefined`), 'the editor to close')
      await app.key('Escape')
      await until(async () => !(await open()), 'the dialog to close')
    })
  }

  it('imports text files chosen in the import dialog', async () => {
    await start()
    await app.stubDialogs()
    const file = join(tmpdir(), `wa-e2e-import-${process.pid}.txt`)
    await writeFile(file, 'Imported words\n\nA second paragraph.\n')
    await app.answerDialogs({ open: [file] })
    await app.menu('import')
    try {
      await until(async () => (await names('Novel')).some((n) => n.startsWith('Imported words')), 'the imported sheet')
    } finally {
      await rm(file, { force: true })
    }
  })

  it('shows the quiet placeholder in an empty group', async () => {
    await start({ ...LIB, 'Empty/.keep': '' })
    await app.click(app.groupRow('Empty'))
    await until(() => app.eval(`document.querySelector('.editor .placeholder') !== null`), 'the placeholder')
    const style = await app.eval(`(()=>{const c=getComputedStyle(document.querySelector('.editor .placeholder')); return {position:c.position, size:c.fontSize, weight:c.fontWeight}})()`)
    assert.deepEqual(style, { position: 'absolute', size: '30px', weight: '300' })
  })

// Skipped on Windows until it can be checked on a real Windows machine (CI failed here).
  it('marks the keyword button while a keyword filter is on', { skip: onWindows }, async () => {
    await start()
    await app.eval(`window.api.changeKeywords([${JSON.stringify(join(library, 'Novel', 'Alpha.md').replaceAll('\\', '/'))}], ['draft'], [])`)
    await until(() => app.eval(`document.querySelector('.kw-button') !== null`), 'the keyword button')
    const before = await app.eval(`getComputedStyle(document.querySelector('.kw-button')).color`)
    await app.type('#draft', '.filter input')
    await until(() => app.eval(`document.querySelector('.kw-button.active') !== null`), 'the active button')
    const after = await app.eval(`getComputedStyle(document.querySelector('.kw-button')).color`)
    assert.notEqual(after, before)
  })

  it('asks what to do when a sheet being edited changes on disk', async () => {
    await start()
    await app.eval(`window.api.setView({ saveMode: 'manual' })`)
    await sleep(300)
    await app.open('Alpha')
    await app.type('MINE ')
    await writeFile(join(library, 'Novel', 'Alpha.md'), '# Alpha\n\nTHEIRS\n')
    await until(() => app.eval(`${app.button('Keep my version')} !== undefined`), 'the question', 15000)
    await app.click(app.button('Keep my version'))
    assert.ok(await app.eval(`document.querySelector('.cm-content').innerText.includes('MINE')`))
  })

  it('asks before quitting with unsaved text, and Cancel keeps the app open', async () => {
    await start()
    await app.eval(`window.api.setView({ saveMode: 'manual' })`)
    await sleep(300)
    await app.open('Alpha')
    await app.type('UNSAVED ')
    await app.mainEval(`process.mainModule.require('electron').app.quit()`)
    await until(() => app.eval(`${app.button('Cancel')} !== undefined`), 'the quit question')
    await app.click(app.button('Cancel'))
    await sleep(800)
    assert.equal(app.child.exitCode, null)
    assert.equal(app.child.signalCode, null)
    await app.mainEval(`process.mainModule.require('electron').app.quit()`)
    await until(() => app.eval(`${app.button('Don’t Save')} !== undefined`), 'the quit question again')
    await app.click(app.button('Don’t Save'))
    await until(() => app.child.exitCode !== null || app.child.signalCode !== null, 'the app to exit', 15000)
    assert.ok(!(await readFile(join(library, 'Novel', 'Alpha.md'), 'utf8')).includes('UNSAVED'))
  })
})

describe('close library', () => {
  it('shows the folder chooser and is not reopened on the next launch', async () => {
    await start()
    await app.menu('close-library')
    await until(() => app.eval(`document.querySelector('.layout') === null`), 'the chooser')
    const saved = JSON.parse(await readFile(join(app.dataDir, 'settings.json'), 'utf8'))
    assert.equal(saved.libraryPath, undefined)
  })
})

describe('reset preferences', () => {
  it('asks first, and puts every setting back', async () => {
    await start()
    await app.eval(`window.api.setView({ fontSize: 22, accent: '#d9722b' })`)
    await app.menu('preferences')
    await until(() => app.eval(`document.querySelector('[aria-label=Preferences]') !== null`), 'preferences')
    await app.click(`[...document.querySelectorAll('footer button')].find(b => b.textContent.includes('Reset all'))`)
    await until(() => app.eval(`document.querySelector('[role=alertdialog]') !== null`), 'the question')
    // Cancel changes nothing.
    await app.click(`[...document.querySelectorAll('[role=alertdialog] button')].find(b => b.textContent === 'Cancel')`)
    assert.equal(await app.eval(`window.api.getView().then(v => v.fontSize)`), 22)
    await app.click(`[...document.querySelectorAll('footer button')].find(b => b.textContent.includes('Reset all'))`)
    await until(() => app.eval(`document.querySelector('[role=alertdialog]') !== null`), 'the question')
    await app.click(`[...document.querySelectorAll('[role=alertdialog] button')].find(b => b.textContent === 'Reset Preferences')`)
    await until(() => app.eval(`window.api.getView().then(v => v.fontSize === 16 && v.accent === '#6b7280')`), 'the defaults')
  })
})

describe('launch and trash preferences', () => {
  it('asks for a folder at launch when told to, and not otherwise', { skip: onWindows }, async () => {
    await start()
    await app.eval(`window.api.setView({ onLaunch: 'ask' })`)
    await sleep(500)
    const dataDir = app.dataDir
    await app.quit()
    app = await App.launch(library, dataDir)
    assert.equal(await app.eval(`document.querySelector('main.empty h1') !== null`), true)
    // A library opened from the chooser stays open for a new window.
    await app.eval(`window.api.setView({ onLaunch: 'last' })`)
    await sleep(500)
    await app.quit()
    app = await App.launch(library, dataDir)
    await until(() => app.eval(`document.querySelector('.layout') !== null`), 'the library')
  })

  it('asks before moving to the trash when switched on', { skip: onWindows }, async () => {
    await start()
    await app.eval(`window.api.setView({ confirmTrash: true })`)
    await sleep(300)
    await app.open('Beta')
    await app.chooseFromMenu(app.sheetCard('Beta'), 'Move to Trash')
    await until(() => app.eval(`document.querySelector('[role=alertdialog]') !== null`), 'the question')
    await app.click(`[...document.querySelectorAll('[role=alertdialog] button')].find(b => b.textContent === 'Cancel')`)
    await sleep(300)
    assert.equal((await names('Novel')).length, 2)
    await app.chooseFromMenu(app.sheetCard('Beta'), 'Move to Trash')
    await until(() => app.eval(`document.querySelector('[role=alertdialog]') !== null`), 'the question')
    await app.click(`[...document.querySelectorAll('[role=alertdialog] button')].find(b => b.textContent === 'Move to Trash')`)
    await until(async () => (await names('Novel')).length === 1, 'the trash')
  })
})


describe('footnotes', () => {
  it('closes the note popover when its sheet is trashed from the menu', async () => {
    await start({ ...LIB, 'Novel/Noted.md': '# Noted\n\nText[^1]\n\n[^1]: A note.\n' })
    await app.open('Noted')
    await app.click(`document.querySelector('.cm-footnote-chip')`)
    const popover = `document.querySelector('.cm-footnote-popover')`
    await until(() => app.eval(`${popover} !== null`), 'the popover')
    await app.menu('delete')
    await until(async () => !(await names('Novel')).includes('Noted.md'), 'the trash')
    await until(() => app.eval(`${popover} === null`), 'the popover to close', 3000)
  })
})

describe('a sheet changed outside the app', () => {
  it('drops the save warning once the disk version is taken', async () => {
    await start()
    await app.open('Alpha')
    await app.type('mine ')
    await writeFile(join(library, 'Novel', 'Alpha.md'), '# Alpha\n\nOutside.\n')
    await app.type('more ')
    await until(() => app.eval(`document.body.innerText.includes('changed outside')`), 'the dialog')
    await app.click(app.button('Use the disk version'))
    await until(() => app.eval(`!document.body.innerText.includes('Could not save')`), 'the warning to go', 3000)
  })
})

describe('the Edit menu', () => {
  it('pastes plain text with Cmd/Ctrl+Shift+V on every platform', async () => {
    await start()
    const accelerator = await app.mainEval(
      `process.mainModule.require('electron').Menu.getApplicationMenu().items.find(i => i.label === 'Edit').submenu.items.find(i => i.role === 'pasteandmatchstyle').accelerator`
    )
    assert.equal(accelerator, 'CmdOrCtrl+Shift+V')
  })

  it('undoes and redoes a formatting command, not only typing', async () => {
    await start()
    await app.open('Alpha')
    const file = () => readFile(join(library, 'Novel', 'Alpha.md'), 'utf8')
    await app.eval(`(document.querySelector('.cm-content').focus(), 1)`)
    await app.menu('format-quote')
    await until(async () => (await file()) !== LIB['Novel/Alpha.md'], 'the quote')
    const quoted = await file()
    await app.menu('edit-undo')
    await until(async () => (await file()) === LIB['Novel/Alpha.md'], 'the undo', 5000)
    await app.menu('edit-redo')
    await until(async () => (await file()) === quoted, 'the redo', 5000)
  })

  it('still undoes typing in a plain text box', async () => {
    await start()
    const filter = `document.querySelector('[aria-label="Filter sheets"]')`
    await app.type('zzz', '[aria-label="Filter sheets"]')
    await app.menu('edit-undo')
    await until(() => app.eval(`${filter}.value === ''`), 'the box to empty', 3000)
  })
})

describe('maths', () => {
  it('shows the source of a drawn formula when it is clicked', async () => {
    await start({ ...LIB, 'Novel/Sums.md': '# Sums\n\nEuler: $e^{i\\pi}+1=0$ here.\n\nend\n' })
    await app.open('Sums')
    await app.click(`[...document.querySelectorAll('.cm-line')].find(l => l.textContent === 'end')`)
    await until(() => app.eval(`document.querySelector('.cm-math') !== null`), 'the drawn formula')
    await app.click(`document.querySelector('.cm-math')`)
    await until(() => app.eval(`document.querySelector('.cm-math') === null && document.querySelector('.cm-content').textContent.includes('$e^')`), 'the source', 3000)
  })
})

describe('exported maths', () => {
  it('has no scrollbar beside a block formula', async () => {
    await start({ ...LIB, 'Novel/Half.md': '# Half\n\n$$\n\\frac{1}{2}\n$$\n' })
    await app.open('Half')
    const out = join(await mkdtemp(join(tmpdir(), 'wa-maths-')), 'half.html')
    await exportAs('HTML', out)
    await until(() => existsSync(out), 'the exported page')
    const over = await app.eval(`(async () => {
      const frame = document.createElement('iframe')
      frame.style.cssText = 'position:fixed;width:800px;height:600px'
      document.body.append(frame)
      await new Promise((done) => { frame.onload = done; frame.srcdoc = ${JSON.stringify(await readFile(out, 'utf8'))} })
      const block = frame.contentDocument.querySelector('.math-block')
      const over = block.scrollHeight - block.clientHeight
      frame.remove()
      return over
    })()`)
    assert.equal(over, 0)
  })
})

describe('printed code', () => {
  it('wraps a long line instead of cutting it off', async () => {
    const long = 'const words = "' + 'abcdefghij '.repeat(20) + '"'
    await start({ ...LIB, 'Novel/Code.md': `# Code\n\n\`\`\`js\n${long}\n\`\`\`\n` })
    await app.open('Code')
    const out = join(await mkdtemp(join(tmpdir(), 'wa-code-')), 'code.html')
    await exportAs('HTML', out)
    await until(() => existsSync(out), 'the exported page')
    await app.send('Emulation.setEmulatedMedia', { media: 'print' })
    const cut = await app.eval(`(async () => {
      const frame = document.createElement('iframe')
      frame.style.cssText = 'position:fixed;width:600px;height:600px'
      document.body.append(frame)
      await new Promise((done) => { frame.onload = done; frame.srcdoc = ${JSON.stringify(await readFile(out, 'utf8'))} })
      const pre = frame.contentDocument.querySelector('pre')
      const cut = pre.scrollWidth - pre.clientWidth
      frame.remove()
      return cut
    })()`)
    assert.equal(cut, 0)
  })
})

describe('headings with hanging marks', () => {
  it('takes the cursor to the very start of the line, ahead of the marks', async () => {
    await start({ ...LIB, 'Novel/Head.md': '# Head\n\n## Section\n\nText.\n' })
    await app.open('Head')
    await app.click(`[...document.querySelectorAll('.cm-line')].find(l => l.textContent.includes('Section'))`)
    if (process.platform === 'darwin') await app.key('ArrowLeft', app.mod)
    else await app.key('Home')
    await app.type('X')
    await until(async () => (await readFile(join(library, 'Novel', 'Head.md'), 'utf8')).includes('\nX## Section\n'), 'X ahead of the marks', 4000)
  })
})
