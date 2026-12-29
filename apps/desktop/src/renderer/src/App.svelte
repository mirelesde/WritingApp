<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import {
    listSheets,
    findConflictCopies,
    groupLabel,
    resolveWikiLink,
    type GroupNode,
    type ColorTheme,
    allSheets as librarySheets,
    AUTOSAVE_DELAY_MS,
  } from '@inkwright/core'
  import type { LibraryInfo, MenuCommand } from '../../preload/api'
  import { applyView } from './view'
  import { ViewState } from './viewState.svelte'
  import { PaneWidths } from './paneWidths.svelte'
  import { RecoveryFlow } from './recoveryFlow.svelte'
  import { KeyboardFlow } from './keyboardFlow'
  import { DragDrop } from './dragDrop.svelte'
  import { NodeOps } from './nodeOps.svelte'
  import { SheetRun } from './sheetRun.svelte'
  import { DiskConflicts } from './diskConflicts.svelte'
  import { editHistory } from './editHistory'
  import { TabDrag } from './tabDrag'
  import { SheetCreation } from './sheetCreation.svelte'
  import { Trail } from './trail.svelte'
  import { UnsavedPrompt } from './unsavedPrompt.svelte'
  import { UnsavedResolver } from './unsavedResolver'
  import { TabsState } from './tabsState.svelte'
  import { SelectionState } from './selectionState.svelte'
  import { GroupNav } from './groupNav.svelte'
  import { ExportFlow } from './exportFlow.svelte'
  import { UnusedImages } from './unusedImages.svelte'
  import { buildPaletteCommands, isTemplateCommand } from './paletteCommands'
  import { findScopeOptions } from './findScopes'
  import { ConflictFlow } from './conflictFlow.svelte'
  import { createSaveGuard, SaveConflict } from './conflict'
  import ConflictDialog from './ConflictDialog.svelte'
  import ConflictCopyDialog from './ConflictCopyDialog.svelte'
  import RecoveryDialog from './RecoveryDialog.svelte'
  import CleanUpImages from './CleanUpImages.svelte'
  import KeywordsDialog from './KeywordsDialog.svelte'
  import ContextMenu from './ContextMenu.svelte'
  import { ContextMenus } from './contextMenus.svelte'
  import CommandPalette from './CommandPalette.svelte'
  import type { PaletteCommand } from './palette'
  import { createAutosaver, type SaveStatus } from './autosave'
  import UnsavedDialog from './UnsavedDialog.svelte'
  import Editor from './Editor.svelte'
  import { clickDestination, EMPTY_TAB, TabFlow } from './tabFlow'
  import { SelectionFlow } from './selectionFlow'
  import { OpRunner } from './opRunner'
  import { OutlineState } from './outlineState.svelte'
  import { Navigation } from './navigation'
  import { sheetToFocusAtEnd } from './pageClick'
  import { runInOwnGroup, tabHasChanges as tabHasChangesIn, sheetName as sheetNameIn } from './tabRuns'
  import { SheetList } from './sheetList.svelte'
  import { GroupWords } from './groupWords.svelte'
  import { takeExternalChange, type ExternalHost } from './externalChanges'
  import { KeywordEdit } from './keywordEdit.svelte'
  import { FindFlow } from './findFlow.svelte'
  import { MoveFlow } from './moveFlow.svelte'
  import { runMenuCommand, type CommandActions } from './menuCommands'
  import { EditorActions } from './editorActions'
  import LibraryPane from './LibraryPane.svelte'
  import Welcome from './Welcome.svelte'
  import MovePicker from './MovePicker.svelte'
  import FindBar from './FindBar.svelte'
  import QuickOpen from './QuickOpen.svelte'
  import StatusBar from './StatusBar.svelte'
  import SheetsPane from './SheetsPane.svelte'
  import TabBar from './TabBar.svelte'
  import type { FormatKind, LineStyle } from './blockStyle'
  import Preferences from './Preferences.svelte'
  import ConfirmDialog from './ConfirmDialog.svelte'
  import Toast from './Toast.svelte'
  import EditorBar from './EditorBar.svelte'
  import Outline from './Outline.svelte'
  import ExportPreview from './ExportPreview.svelte'
  import {
    errorMessage,
    runOf,
  } from './organise'
  import {
    findGroup,
    sheetExists,
    SORTS
  } from './listing'

  const isMac = navigator.platform.startsWith('Mac')
  const keyMod = isMac ? '⌘' : 'Ctrl+'
  const keyShift = isMac ? '⇧' : 'Shift+'

  let library = $state<LibraryInfo | null>(null)
  let loading = $state(true)
  const nav = new GroupNav()
  // Sheet selection: any number of sheets; `cursor` is the one that arrow
  // keys move from, `anchor` the fixed end of a Shift-extended range.
  const sel = new SelectionState()
  // The sheets being edited: one, or a whole glued run. Set only once their text has loaded.
  const run = new SheetRun({
    readSheet: (path) => window.api.readSheet(path),
    pathsOf: runPaths,
    trust: (path, text) => guard.trust(path, text),
    pending: (path) => autosaver.pending(path)
  })
  const words = new GroupWords(window.api)
  let saveStatus = $state<SaveStatus>('saved')
  let notice = $state('')
  let info = $state('')
  let infoTimer: ReturnType<typeof setTimeout> | undefined
  let focusEditor = $state(false)
  const widths = new PaneWidths()
  /** Drags the hairline after the group list or the sheet list to resize it. */
  function startResize(which: 'library' | 'sheets', event: PointerEvent): void {
    event.preventDefault()
    const startX = event.clientX
    const start = widths[which]
    document.body.classList.add('resizing-panes')
    const move = (e: PointerEvent): void => widths.set(which, start + e.clientX - startX)
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      document.body.classList.remove('resizing-panes')
      widths.save()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  const ui = new ViewState(
    (change) => window.api.setView(change),
    () => void autosaver.flush(),
    () => editing.focus()
  )
  let treeEl = $state<HTMLElement>()
  let sheetsEl = $state<HTMLElement>()
  let editors = $state<Record<string, Editor | undefined>>({})

  const guard = createSaveGuard({
    read: (path) => window.api.readSheet(path),
    write: (path, content) => window.api.writeSheet(path, content)
  })
  /** Sheets with changes that are not on disk. Only ever non-empty for long when saving is manual. */
  let dirty = $state<string[]>([])
  const manual = (): boolean => prefs?.saveMode === 'manual'
  /** Saves what is outstanding, except in manual mode, where nothing is saved until asked. */
  async function settle(): Promise<void> {
    if (!manual()) await autosaver.flush()
  }
  const autosaver = createAutosaver({
    save: async (path, content) => {
      try {
        await guard.save(path, content)
        // The edit may have added or removed a picture's link.
        unused.check()
      } catch (e) {
        if (e instanceof SaveConflict) diskConflicts.raise(path, run.edits[path] ?? content, e.disk)
        throw e
      }
    },
    onStatus: (status) => (saveStatus = status),
    onUnsaved: (paths) => (dirty = paths),
    enabled: () => prefs?.saveMode === 'auto',
    delay: () => AUTOSAVE_DELAY_MS[prefs?.autosaveDelay ?? 'normal'],
    journal: {
      put: (path, text) => window.api.journalPut(path, text),
      clear: (path) => window.api.journalClear(path)
    }
  })

  const recovery = new RecoveryFlow(window.api, {
    flush: () => autosaver.flush(),
    save: (path, text) => guard.save(path, text),
    showText: (path, text) => {
      run.edits[path] = text
      editors[path]?.replaceText(text)
    },
    trust: (path, text) => guard.trust(path, text),
    info: showInfo,
    fail: (e) => (notice = errorMessage(e))
  })

  /** A sheet that changed on disk while it had unsaved edits, waiting for the user's choice. */
  const diskConflicts = new DiskConflicts({
    trust: (path, text) => guard.trust(path, text),
    baseline: (path) => guard.baseline(path),
    change: (path, text) => autosaver.change(path, text),
    discard: (path) => autosaver.discard(path),
    showText: (path, text) => {
      run.edits[path] = text
      editors[path]?.replaceText(text)
    },
    editor: (path) => editors[path],
    readSheet: (path) => window.api.readSheet(path),
    info: showInfo
  })

  // Remember the open sheet, so the next launch can come back to it.
  $effect(() => {
    const only = sel.only
    if (only) void window.api.setLastSheet(only)
  })

  // Total for the selected group, recounted shortly after the tree or a save changes.
  $effect(() => {
    const path = nav.selectedGroup
    void library
    if (!library || saveStatus !== 'saved') return
    return words.schedule(path)
  })

  const group = $derived(library ? findGroup(library.tree, nav.selectedGroup) : undefined)
  const prefs = $derived(ui.settings)
  const sortBy = $derived(prefs?.sheetSort ?? 'manual')
  /** The sheets with matches while the Find bar is searching more than one sheet, or null. */
  let findHits = $state<string[] | null>(null)
  const list = new SheetList({
    library: () => library,
    group: () => group,
    sortBy: () => sortBy,
    find: () => (findHits && find.current && find.current.scope !== 'sheet' ? { hits: new Set(findHits), library: find.current.scope === 'library' } : null)
  })

  const keywords = new KeywordEdit({
    sheets: () => (library ? librarySheets(library.tree) : []),
    selected: () => [...sel.paths],
    warn: (text) => (notice = text),
    runOp: (op) => runOp(op),
    change: (paths, add, remove) => window.api.changeKeywords(paths, add, remove)
  })

  function labelOf(node: GroupNode | undefined): string | undefined {
    return node ? groupLabel(node) : undefined
  }
  // --- Unused pictures and sync conflict copies -------------------------------

  const unused = new UnusedImages(window.api, { hasLibrary: () => library !== null, info: showInfo })

  function allSheets(group: GroupNode): { name: string; path: string }[] {
    return group.children.flatMap((c) => (c.kind === 'group' ? allSheets(c) : [{ name: c.name, path: c.path }]))
  }
  const conflictPairs = $derived(library ? findConflictCopies(allSheets(library.tree)) : [])
  const conflicts = new ConflictFlow(window.api, {
    pairs: () => conflictPairs,
    flush: () => autosaver.flush(),
    writeText: async (path, text) => {
      await guard.save(path, text)
      run.edits[path] = text
      editors[path]?.replaceText(text)
    },
    trashCopy: (path) => runOp(() => window.api.deleteNodes([path])),
    info: showInfo,
    fail: (e) => (notice = errorMessage(e))
  })

  function clearSheets(): void {
    sel.clear()
    run.clear()
  }

  /** The sheet being typed in: the only one selected, else the first of the open run. */
  function activeEditor(): (typeof editors)[string] | undefined {
    const path = sel.only ?? run.open?.parts[0]?.path
    return path ? editors[path] : undefined
  }
  const editing = new EditorActions({
    editor: activeEditor,
    chooseImages: () => window.api.chooseImages(),
    info: (message) => showInfo(message)
  })

  let styleOpen = $state(false)
  let styleNow = $state<LineStyle>('body')
  function toggleStyleMenu(): void {
    if (!styleOpen) {
      styleNow = activeEditor()?.lineStyle() || 'body'
    }
    styleOpen = !styleOpen
  }
  function applyStyle(kind: FormatKind): void {
    styleOpen = false
    editing.format(kind)
  }
  /** `hint` is the digit after Cmd/Ctrl+Alt; `keys` is a whole shortcut, for the rest. */
  const STYLES: { kind: FormatKind; label: string; hint?: string; keys?: string }[][] = [
    [
      { kind: 'h1', label: 'Heading 1', hint: '1' },
      { kind: 'h2', label: 'Heading 2', hint: '2' },
      { kind: 'h3', label: 'Heading 3', hint: '3' },
      { kind: 'body', label: 'Body text', hint: '4' }
    ],
    [
      { kind: 'quote', label: 'Quote' },
      { kind: 'bullet', label: 'Bulleted list' },
      { kind: 'numbered', label: 'Numbered list' },
      { kind: 'task', label: 'Task list' }
    ],
    [
      { kind: 'strike', label: 'Strikethrough' },
      { kind: 'highlight', label: 'Highlight' },
      { kind: 'code', label: 'Inline code' },
      { kind: 'codeblock', label: 'Code block' },
      { kind: 'comment', label: 'Comment', keys: '/' },
      { kind: 'rule', label: 'Horizontal rule' }
    ]
  ]


  const outline = new OutlineState({
    parts: () => run.open?.parts,
    edited: (path) => run.edits[path],
    library: () => library,
    selected: () => sel.paths,
    goTo: (path, offset) => editors[path]?.goTo(offset)
  })

  let preferencesOpen = $state(false)

  /** A question waiting for the writer, answered by `ask`'s promise. */
  let question = $state<{ title: string; body: string; yes: string; answer: (yes: boolean) => void } | null>(null)
  function ask(title: string, body: string, yes: string): Promise<boolean> {
    return new Promise((resolve) => {
      question = {
        title,
        body,
        yes,
        answer: (ok) => {
          question = null
          resolve(ok)
        }
      }
    })
  }

  let themes = $state<ColorTheme[]>([])
  const activeTheme = $derived(themes.find((t) => t.id === prefs?.colorTheme))
  function refreshThemes(): void {
    void window.api.listThemes().then((found) => (themes = found))
  }
  $effect(() => {
    if (prefs) applyView(prefs, activeTheme)
  })

  async function chooseLibrary(): Promise<void> {
    if (!(await resolveUnsaved(autosaver.unsavedPaths(), 'library'))) return
    await autosaver.flush()
    const info = await window.api.chooseLibrary()
    if (info) showLibrary(info)
  }

  /** Saves what is outstanding, then closes the library; the next launch asks for a folder. */
  async function closeLibrary(): Promise<void> {
    if (!(await resolveUnsaved(autosaver.unsavedPaths(), 'library'))) return
    await autosaver.flush()
    await window.api.closeLibrary()
  }

  /** The sheets that read as one with `path`: its glued run, or just itself. */
  function runPaths(path: string): string[] {
    return runOf(group?.children ?? [], path)
  }

  /** Brings a sheet's part of the open run into view. */
  async function scrollToPart(path: string): Promise<void> {
    await tick()
    document.querySelector(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'start' })
  }

  // --- Tabs ----------------------------------------------------------------

  // Each tab holds a sheet; opening another sheet in the front tab replaces it. The
  // bar shows only when there are two or more.
  const tabs = new TabsState()

  $effect(() => {
    const only = sel.only
    if (!only) return
    untrack(() => tabs.follow(only, manual(), tabHasChanges))
  })

  // Sheets that were deleted or moved away take their tabs with them.
  $effect(() => {
    const tree = library?.tree
    if (!tree) return
    untrack(() => tabs.prune((p) => p === EMPTY_TAB || sheetExists(tree, p)))
  })

  const tabTitles = $derived(
    new Map((library ? listSheets(library.tree) : []).map((s) => [s.path, s.title || 'Untitled']))
  )

  const runFor = (path: string): string[] => runInOwnGroup(library?.tree, path)
  const tabHasChanges = (path: string): boolean => tabHasChangesIn(library?.tree, dirty, path)
  const sheetName = (path: string): string => sheetNameIn(tabTitles, path)

  const unsavedPrompt = new UnsavedPrompt()
  const unsavedResolver = new UnsavedResolver({
    manual,
    dirty: () => dirty,
    name: sheetName,
    ask: (names, what) => unsavedPrompt.ask(names, what),
    discard: (path) => {
      autosaver.discard(path)
      // The card and any editor still showing the sheet held the typed text; show what is on disk again.
      void window.api.readSheet(path).then(
        (saved) => {
          list.edited(path, saved)
          if (run.edits[path] !== undefined) run.edits[path] = saved
          editors[path]?.replaceText(saved)
        },
        () => {}
      )
    },
    flush: (paths) => autosaver.flush(paths),
    unsaved: () => autosaver.unsavedPaths(),
    warn: (text) => (notice = text)
  })
  const resolveUnsaved = unsavedResolver.resolve

  const tabFlow = new TabFlow(tabs, {
    only: () => sel.only,
    reveal: (path) => (path ? revealSheet(path) : setSelection([], null)),
    runFor,
    resolveUnsaved,
    closeWindow: () => void window.api.closeWindow(),
    exists: (path) => (library ? sheetExists(library.tree, path) : false)
  })

  const tabDrag = new TabDrag(tabs, {
    hasChanges: tabHasChanges,
    sheetExists: (path) => (library ? sheetExists(library.tree, path) : false),
    show: tabFlow.show,
    close: tabFlow.close,
    newWindow: (path, at) => window.api.newWindow(path, at),
    windowSize: () => ({ width: window.innerWidth, height: window.innerHeight })
  })

  // --- Back and forward ---------------------------------------------------

  const trail = new Trail({
    exists: (path) => (library ? sheetExists(library.tree, path) : false),
    show: (path) => revealSheet(path, false)
  })

  const selection = new SelectionFlow(window.api, sel, run, {
    settle,
    visit: (path) => trail.visit(path),
    wantFocus: (focus) => (focusEditor = focus),
    focusEditor: (path) => editors[path]?.focus(),
    focusAt: (path, where) => editors[path]?.focusAt(where),
    scrollToPart,
    reveal: (path) => revealSheet(path, false),
    manual,
    hasUnsaved: () => autosaver.unsavedPaths().length > 0,
    apply: (result) => runOp(() => Promise.resolve(result)),
    listPaths: () => list.paths,
    keywordMode: () => list.keywordMode
  })
  const { setSelection, focusedPart, crossEdge } = selection

  /**
   * Clicking a sheet in the list. By default it fills the current tab; the "open in" preference
   * can send a plain click on a different sheet to a new tab or window instead.
   */
  const clickSheet = (path: string, e: Pick<MouseEvent, 'shiftKey' | 'metaKey' | 'ctrlKey'>): Promise<void> => {
    const plain = !e.shiftKey && !e.metaKey && !e.ctrlKey
    const to = list.keywordMode ? 'here' : clickDestination(prefs?.openSheetIn ?? 'same', plain, sel.only, path)
    if (to === 'here') return selection.clickSheet(path, e)
    return to === 'tab' ? tabFlow.open(path) : window.api.newWindow(path)
  }

  const opRunner = new OpRunner(sel, run, {
    flush: () => autosaver.flush(),
    library: () => library,
    setLibrary: (info) => (library = info),
    remap: (change, tree) => {
      sel.remap(change)
      tabs.remap(change)
      nav.follow(tree, change)
    },
    notice: (text) => (notice = text),
    // The editors keep the text they were given; show what a replace or an undo wrote to disk.
    reloaded: () => {
      for (const part of run.open?.parts ?? []) {
        const editor = editors[part.path]
        if (editor && editor.getText() !== part.text) editor.replaceText(part.text)
      }
    }
  })
  const { runOp, refreshOpen } = opRunner

  function showInfo(text: string): void {
    info = text
    clearTimeout(infoTimer)
    infoTimer = setTimeout(() => (info = ''), 3000)
  }

  const navigation = new Navigation(nav, sel, {
    settle,
    setLibrary: (info) => (library = info),
    library: () => library,
    clearSheets,
    setSelection,
    clearFilter: () => (list.filter = ''),
    firstListed: () => list.listed[0]?.path,
    closeQuick: () => (quickOpening = false),
    onOpened: () => {
      void recovery.check()
      unused.check()
    }
  })
  const { showLibrary, selectGroup, revealSheet } = navigation

  const ops = new NodeOps(window.api, sel, nav, {
    library: () => library,
    runOp,
    setSelection,
    selectGroup,
    clearSheets,
    treeFocused: () => treeEl?.contains(document.activeElement) ?? false,
    focusTree: async () => {
      await tick()
      treeEl?.focus()
    },
    cursor: () => {
      const part = run.open?.parts.find((p) => editors[p.path]?.cursorInfo())
      const where = part && editors[part.path]?.cursorInfo()
      return part && where ? { path: part.path, text: where.text, offset: where.offset } : undefined
    },
    info: showInfo,
    warn: (text) => (notice = text),
    confirmTrash: async (paths) => {
      if (!prefs?.confirmTrash) return true
      const name = (p: string): string => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, '')
      return ask(
        paths.length === 1 ? `Move “${name(paths[0]!)}” to the trash?` : `Move ${paths.length} items to the trash?`,
        'You can bring them back with Undo (Cmd/Ctrl+Alt+Z), or from the computer’s trash.',
        'Move to Trash'
      )
    }
  })


  const menus = new ContextMenus(window.api, {
    hasLibrary: () => library !== null,
    isMac,
    isSelected: (path) => sel.has(path),
    selectSheet: (path) => setSelection([path], path),
    selectedGroup: () => nav.selectedGroup,
    selectGroup: (path) => void selectGroup(path),
    canPaste: () => ops.clip !== null,
    tick,
    focusTree: () => treeEl?.focus(),
    newSheet: () => creation.newSheet(),
    newGroup: (atRoot) => ops.newGroup(atRoot),
    openTab: (path) => tabFlow.open(path),
    openKeywords: () => keywords.open(),
    startRename: (path) => void ops.startRename(path),
    duplicate: () => ops.duplicate(),
    paste: () => ops.paste(),
    copy: (cut) => ops.copy(cut),
    remove: () => ops.remove(),
    moveTo: () => move.open()
  })

  /** Every sheet title, for wiki links. */
  const sheetTitles = $derived(library ? listSheets(library.tree).map((s) => s.title) : [])

  /** Opens the sheet a [[link]] names; a link to nothing creates that sheet beside the current one. */
  const creation = new SheetCreation(window.api, sel, {
    resolveLink: (target) => (library ? resolveWikiLink(library.tree, target) : null) ?? undefined,
    reveal: (path) => revealSheet(path),
    group: () => group,
    runOp: (op) => runOp(op),
    setSelection,
    selectCopies: (paths) => ops.selectCopies(paths),
    settle,
    flush: () => autosaver.flush(),
    currentText: () => {
      const path = sel.only ?? run.open?.parts[0]?.path
      return path ? editors[path]?.getText() : undefined
    },
    info: showInfo,
    warn: (text) => (notice = text)
  })

  /** A click on the empty page around the text puts the cursor at the end. */
  function clickBelowText(e: MouseEvent): void {
    // The editor has already dealt with it. It may have redrawn what was clicked
    // (a formula turning into its source), which then looks like it is outside.
    if (e.defaultPrevented || !(e.target as Node).isConnected) return
    const box = e.currentTarget as HTMLElement
    const path = sheetToFocusAtEnd(
      {
        button: e.button,
        onContent: (e.target as HTMLElement).closest('.cm-editor, .seam, button, a, input') !== null,
        clientX: e.clientX,
        contentRight: box.getBoundingClientRect().left + box.clientWidth
      },
      run.open?.parts ?? []
    )
    if (!path) return
    e.preventDefault()
    editors[path]?.focusAt('end')
  }

  function edited(path: string, content: string): void {
    autosaver.change(path, content)
    run.edits[path] = content
    list.edited(path, content)
  }

  function toggle(path: string): void {
    nav.toggle(path)
  }

  // --- Changes made outside the app -----------------------------------------

  const externalHost: ExternalHost = {
    library: () => library,
    setLibrary: (info) => (library = info),
    openPaths: () => run.open?.parts.map((p) => p.path) ?? [],
    checkImages: () => unused.check(),
    keepGroup: (info) => nav.keep(info.tree, info.tree.path),
    clearSheets,
    refreshOpen: () => refreshOpen(false),
    checkConflicts: (paths) => diskConflicts.check(paths)
  }
  const externalChange = (info: LibraryInfo): Promise<void> => takeExternalChange(info, externalHost)

  // --- Quick open --------------------------------------------------------------

  let quickOpening = $state(false)

  function openQuick(): void {
    searchReturnFocus = document.activeElement as HTMLElement | null
    quickOpening = true
  }

  function closeQuick(): void {
    quickOpening = false
    searchReturnFocus?.focus()
  }

  // --- Search ----------------------------------------------------------------

  let searchReturnFocus: HTMLElement | null = null
  let findBar = $state<FindBar>()

  /** The scopes the Find bar offers: the open sheet, the selected group, the library. */
  const findScopes = $derived(
    library
      ? findScopeOptions(
          library.tree,
          nav.selectedGroup,
          sel.only && run.open ? { path: sel.only, title: tabTitles.get(sel.only) ?? 'this sheet' } : undefined
        )
      : []
  )

  const find = new FindFlow(window.api, {
    scopes: () => findScopes,
    selectedText: () => run.selectedText,
    only: () => sel.only,
    selectedGroup: () => nav.selectedGroup,
    restore: (groupPath, sheet) => {
      if (!library || !findGroup(library.tree, groupPath)) return
      if (nav.selectedGroup !== groupPath) nav.reveal(groupPath, library.tree.path)
      // Back on the sheet that was open, if the one the search left open is not in this group's list.
      const now = sel.only
      if (sheet && sheetExists(library.tree, sheet) && (!now || !list.has(now))) void setSelection([sheet], sheet, false)
    },
    editor: (path) => editors[path],
    // A closed editor leaves null behind, not undefined.
    editors: () => Object.entries(editors).filter((e): e is [string, Editor] => !!e[1]),
    openSheet: async (path) => {
      if (!library) return
      if (!list.has(path)) nav.reveal(path.slice(0, path.lastIndexOf('/')), library.tree.path)
      await setSelection([path], path, false)
    },
    focusBar: (seed, replace) => findBar?.focusQuery(seed, replace),
    tick,
    rememberFocus: () => {
      const was = document.activeElement as HTMLElement | null
      return () => was?.focus()
    },
    runOp: (op, reload) => runOp(op, reload),
    flush: () => autosaver.flush(),
    info: showInfo
  })

  // --- Export ----------------------------------------------------------------

  const exporter = new ExportFlow(window.api, {
    fail: (e) => (notice = errorMessage(e)),
    info: showInfo,
    clearNotice: () => (notice = '')
  })

  /** Previews the HTML export of the selected sheets, or of the group when the tree has focus. */
  async function openExport(): Promise<void> {
    if (!library) return
    const inTree = treeEl?.contains(document.activeElement) ?? false
    await exporter.open(!inTree && sel.paths.length > 0 ? sel.paths : [nav.selectedGroup])
  }

  // --- Move to… ------------------------------------------------------------

  const move = new MoveFlow({
    tree: () => library?.tree,
    selectedGroup: () => nav.selectedGroup,
    groupLabel: () => labelOf(group),
    selectedSheets: () => [...sel.paths],
    treeFocused: () => treeEl?.contains(document.activeElement) ?? false,
    rememberFocus: () => {
      const was = document.activeElement as HTMLElement | null
      return () => was?.focus()
    },
    runOp: (op) => runOp(op),
    move: (paths, target) => window.api.move(paths, target),
    expand: (path) => (nav.expanded[path] = true),
    clearSheets,
    warn: (text) => (notice = text)
  })

  // --- Drag and drop -------------------------------------------------------

  const dnd = new DragDrop({
    tree: () => library?.tree,
    selectedGroup: () => nav.selectedGroup,
    manualOrder: () => sortBy === 'manual',
    listPaths: () => list.paths,
    isSelected: (path) => sel.has(path),
    selection: () => [...sel.paths], // a plain array: state proxies cannot cross the bridge
    selectOnly: (path) => void setSelection([path], path),
    move: (paths, parent, slot) => runOp(() => window.api.move(paths, parent, slot)),
    expand: (path) => (nav.expanded[path] = true),
    clearSheets
  })

  // --- Keyboard -----------------------------------------------------------

  const keys = new KeyboardFlow({
    cycleTab: (delta) => tabFlow.cycle(delta),
    tree: () => library?.tree,
    expanded: () => nav.expanded,
    setExpanded: (path, open) => (nav.expanded[path] = open),
    selectedGroup: () => nav.selectedGroup,
    selectGroup: (path) => void selectGroup(path),
    renaming: () => ops.renaming !== null,
    startRename: (path) => void ops.startRename(path),
    clipboardKey: (e) => ops.clipboardKey(e),
    move: (paths, parent, slot) => void runOp(() => window.api.move(paths, parent, slot)),
    listPaths: () => list.paths,
    // plain arrays: state proxies cannot cross the bridge
    selection: () => ({ paths: [...sel.paths], cursor: sel.cursor, anchor: sel.anchor }),
    setAnchor: (path) => (sel.anchor = path),
    setSelection: (paths, cursor) => void setSelection(paths, cursor),
    manualOrder: () => sortBy === 'manual',
    siblings: (where) => {
      const parent = library ? findGroup(library.tree, where) : undefined
      return parent?.children.map((c) => c.path)
    },
    focusEditor: (path) => editors[path]?.focus(),
    step: (delta) => void trail.step(delta),
    focusLibrary: () => {
      if (ui.sidebarHidden) ui.sidebarPeek = true
      treeEl?.focus()
    },
    focusSheets: () => sheetsEl?.focus()
  })

  /** Clicking a row selects it but keeps focus on the pane, so keys keep working. */
  function keepFocus(pane: HTMLElement | undefined) {
    return (e: MouseEvent): void => {
      if (!(e.target as HTMLElement).closest('input')) {
        // Not preventDefault: cancelling mousedown stops a drag from starting.
        // Take focus back once the click has had its say instead.
        setTimeout(() => pane?.focus(), 0)
      }
    }
  }

  /** Runs a menu command; the menus and the command palette both come through here. */
  function handleCommand(command: MenuCommand): void {
    if (command === 'close-tab' && !library) void window.api.closeWindow()
    if (!library) return
    runMenuCommand(command, commandActions)
  }

  const commandActions: CommandActions = {
    newTab: tabFlow.newTab,
    closeTab: () => void tabFlow.close(),
    reopenTab: () => void tabFlow.reopen(),
    cycleTab: tabFlow.cycle,
    save: () => void autosaver.flush(manual() ? (run.open?.parts.map((p) => p.path) ?? []) : undefined),
    saveAll: () => void autosaver.flush(),
    toggleSidebar: ui.toggleSidebar,
    toggleSheets: ui.toggleSheets,
    newSheet: () => void creation.newSheet(),
    dailyNote: () => void creation.dailyNote(),
    saveTemplate: () => void creation.saveAsTemplate(),
    openTemplates: () => openPalette(true),
    moveTo: move.open,
    exportHtml: () => void openExport(),
    search: find.search,
    findReplace: () => find.open('sheet', true),
    quickOpen: () => openQuick(),
    commandPalette: () => openPalette(),
    distractionFree: () => void ui.toggleZen(),
    preferences: () => {
      preferencesOpen = true
      refreshThemes() // theme files may have been added since the last look
    },
    closeLibrary: () => void closeLibrary(),
    insertTable: editing.insertTable,
    insertFootnote: editing.insertFootnote,
    insertContents: editing.insertContents,
    insertImage: () => void editing.insertImage(),
    cleanImages: () => void unused.open(),
    resolveConflicts: () => conflicts.restart(),
    goToFootnote: editing.goToFootnote,
    toggleTask: editing.toggleTask,
    jumpHeading: editing.jumpHeading,
    copySheets: (cut) => ops.copy(cut),
    pasteSheets: () => void ops.paste(),
    importFiles: () => void creation.importFiles(),
    fold: (fold, all) => (all ? editing.foldAll(fold) : editing.foldHere(fold)),
    format: editing.format,
    remove: () => void ops.remove(),
    duplicate: () => void ops.duplicate(),
    split: () => void ops.split(),
    merge: () => void ops.merge(),
    glue: (glued) => void ops.glue(glued),
    editKeywords: keywords.open,
    undo: () => void ops.undo(),
    history: (direction) => editHistory(direction, isMac),
    newGroup: (atTop) => void ops.newGroup(atTop)
  }

  // --- Command palette ---------------------------------------------------------

  let palette = $state(false)
  /** Set by New Sheet from Template…, which offers nothing else. */
  let templatesOnly = $state(false)

  function openPalette(onlyTemplates = false): void {
    templatesOnly = onlyTemplates
    searchReturnFocus = document.activeElement as HTMLElement | null
    palette = true
    void creation.loadTemplates()
  }

  function closePalette(): void {
    palette = false
    searchReturnFocus?.focus()
  }

  function runPaletteCommand(command: PaletteCommand): void {
    palette = false
    searchReturnFocus?.focus()
    command.run()
  }

  const paletteCommands = $derived.by(() =>
    buildPaletteCommands({
      keyMod,
      keyShift,
      styles: STYLES,
      sorts: SORTS,
      templates: creation.templates,
      unusedCount: unused.list.length,
      conflictCount: conflictPairs.length,
      zen: ui.zen,
      view: prefs,
      command: handleCommand,
      setView: (patch) => void window.api.setView(patch),
      newFromTemplate: (path) => void creation.fromTemplate(path),
      toggleOutline: ui.toggleOutline
    })
  )

  onMount(() => {
    refreshThemes()
    void window.api.getView().then(ui.apply)
    const unsubscribeView = window.api.onViewChanged(ui.apply)
    window.api
      .getLibrary()
      .then(async (info) => {
        if (!info) return
        showLibrary(info)
        // Pick up where the last session ended.
        // A window opened for a sheet shows that; any other picks up where the last session ended.
        const wanted = (await window.api.initialSheet()) ?? (await window.api.getLastSheet())
        if (wanted && sheetExists(info.tree, wanted)) await revealSheet(wanted, false)
      })
      .finally(() => (loading = false))
    const unsubscribeOpened = window.api.onLibraryOpened(showLibrary)
    const unsubscribeClosed = window.api.onLibraryClosed(navigation.closeLibrary)
    const unsubscribeChanged = window.api.onLibraryChanged((info) => void externalChange(info))
    const unsubscribeMenu = window.api.onMenuCommand(handleCommand)
    const unsubscribeText = window.api.onEditMenu(menus.showText)
    // Last chance to save when the window closes.
    const saveOnClose = (): void => {
      if (!manual()) void autosaver.flush()
    }
    window.addEventListener('beforeunload', saveOnClose)
    // The main process holds the window open until this finishes.
    const unsubscribeFlush = window.api.onFlushRequest(() => {
      void (async () => {
        const waiting = autosaver.unsavedPaths()
        if (manual() && waiting.length > 0) {
          // Asking the user can take longer than the main process is willing to wait.
          window.api.holdClose()
          if (!(await resolveUnsaved(waiting, 'window'))) {
            window.api.closeCancelled()
            return
          }
        } else await autosaver.flush()
        window.api.flushed()
      })()
    })
    return () => {
      unsubscribeFlush()
      unsubscribeOpened()
      unsubscribeClosed()
      unsubscribeChanged()
      unsubscribeMenu()
      unsubscribeText()
      unsubscribeView()
      window.removeEventListener('beforeunload', saveOnClose)
    }
  })
</script>

<svelte:window onkeydown={keys.window} />

{#if loading}
  <Welcome loading />
{:else if !library}
  <Welcome onchoose={chooseLibrary} />
{:else}
  <div
    class="layout"
    class:collapsed={ui.zen}
    class:no-library={ui.sidebarHidden && !ui.zen}
    class:no-sheets={ui.sheetsCollapsed && !ui.zen}
    class:zen={ui.zen}
    style:--library-w="{widths.library}px"
    style:--sheets-w="{widths.sheets}px"
  >
    {#if ui.sidebarHidden}
      <div class="edge" role="presentation" onmouseenter={ui.peek}></div>
    {/if}
    <div
      class="sidebar"
      class:peek={ui.sidebarPeek}
      role="presentation"
      onmouseenter={ui.peek}
      onmouseleave={ui.unpeek}
    >
    <LibraryPane
      {library}
      showCounts={prefs?.groupCounts !== false}
      selectedGroup={nav.selectedGroup}
      expanded={nav.expanded}
      renaming={ops.renaming}
      conflictCount={conflictPairs.length}
      {keyMod}
      {keyShift}
      bind:el={treeEl}
      dnd={dnd.tree}
      onkeydown={keys.tree}
      onmousedown={keepFocus(treeEl)}
      onfocusout={(e) => {
        const box = e.currentTarget.closest('.sidebar')
        if (ui.sidebarHidden && !box?.contains(e.relatedTarget as Node | null)) ui.sidebarPeek = false
      }}
      onnewgroup={() => void ops.newGroup(false)}
      onhide={ui.toggleSidebar}
      onselect={(path) => void selectGroup(path)}
      ontoggle={toggle}
      onstartrename={ops.startRename}
      oncommitrename={ops.commitRename}
      oncancelrename={ops.finishRename}
      oncolor={(path, color) => void runOp(() => window.api.setColor(path, color))}
      onnodemenu={(kind, path, at) => void menus.showNode(kind, path, at)}
      onconflicts={conflicts.restart}
    />

    <SheetsPane
      title={labelOf(group) ?? ''}
      {sortBy}
      listed={list.listed}
      shown={list.shown}
      shownSections={list.shownSections}
      knownKeywords={list.knownKeywords}
      parsedFilter={list.parsedFilter}
      keywordMode={list.keywordMode}
      bind:filter={list.filter}
      bind:el={sheetsEl}
      {sel}
      gluedFrom={list.gluedFrom}
      sheetHint={dnd.sheetHint}
      {keyMod}
      whereIs={list.whereIs}
      onkeydown={keys.sheets}
      onmousedown={keepFocus(sheetsEl)}
      onpaneover={dnd.paneOver}
      onpanedrop={dnd.drop}
      onsheetdragstart={dnd.sheetStart}
      onsheetdragend={dnd.end}
      onsheetdragover={dnd.sheetOver}
      onsheetclick={clickSheet}
      onsheetmenu={(path, at) => void menus.showNode('sheet', path, at)}
      menuTarget={menus.target}
      onnew={() => void creation.newSheet()}
      onsort={(value) => void window.api.setView({ sheetSort: value })}
    />

      {#if !ui.sidebarHidden && !ui.zen}
        <div
          class="resize"
          style:left="calc(var(--library-w) - 3px)"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize group list"
          onpointerdown={(e) => startResize('library', e)}
          ondblclick={() => widths.reset('library')}
        ></div>
        {#if !ui.sheetsCollapsed}
          <div
            class="resize"
            style:left="calc(var(--library-w) + var(--sheets-w) - 3px)"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sheet list"
            onpointerdown={(e) => startResize('sheets', e)}
            ondblclick={() => widths.reset('sheets')}
          ></div>
        {/if}
      {/if}
    </div>

    <section class="editor" aria-label="Editor" ondragover={tabDrag.over} ondrop={(e) => void tabDrag.drop(e)}>
      <EditorBar
        sidebarCollapsed={ui.sidebarCollapsed}
        sheetsCollapsed={ui.sheetsCollapsed}
        outlineOpen={ui.outlineOpen}
        canBack={trail.canBack}
        canForward={trail.canForward}
        finding={find.current !== null}
        hasSheet={run.open !== null}
        {styleOpen}
        {styleNow}
        styles={STYLES}
        showSave={!!run.open && (prefs?.saveIndicator !== false || saveStatus === 'error')}
        {saveStatus}
        auto={prefs?.saveMode === 'auto'}
        {keyMod}
        ontogglesidebar={ui.toggleSidebar}
        ontogglesheets={ui.toggleSheets}
        ontoggleoutline={ui.toggleOutline}
        onstep={(d) => void trail.step(d)}
        ontogglefind={find.toggle}
        onformat={editing.format}
        oninsertimage={() => void editing.insertImage()}
        onstylemenu={toggleStyleMenu}
        onstyleclose={() => (styleOpen = false)}
        onstyle={applyStyle}
        onexport={() => void openExport()}
      />
      <div class="above">
      {#if tabs.list.length > 1 && !ui.zen}
        <TabBar
          paths={tabs.list}
          active={tabs.active}
          hint={tabs.hint}
          titles={tabTitles}
          {keyMod}
          hasChanges={tabHasChanges}
          onshow={(i) => void tabFlow.show(i)}
          onclose={tabFlow.close}
          onnew={tabFlow.newTab}
          ondragstart={tabDrag.start}
          ondragend={tabDrag.end}
        />
      {/if}
      {#if find.current && !ui.zen}
        {#key find.current.key}
          <FindBar
            bind:this={findBar}
            scopes={findScopes}
            scope={find.current.scope}
            initialQuery={find.current.query}
            showReplace={find.current.replace}
            host={find.bar}
            onresults={(paths) => (findHits = paths)}
            onclose={find.close}
            onscope={(v) => find.current && (find.current.scope = v)}
          />
        {/key}
      {/if}
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="scroller" onmousedown={clickBelowText}>
      {#if run.error}
        <div class="placeholder error" role="alert">
          <span>Can’t Open This Sheet</span>
          <small>{run.error} It may be locked, or too large to open.</small>
        </div>
      {:else if run.open}
        {#key run.open.parts.map((p) => p.path).join('\n')}
          <div class="run" class:focus-mode={ui.focusMode} class:typewriter={ui.typewriter}>
            {#each run.open.parts as part, i (part.path)}
              {#if i > 0}<hr class="seam" />{/if}
              <div class="part" data-path={part.path}>
                <Editor
                  bind:this={editors[part.path]}
                  text={part.text}
                  onchange={(content) => edited(part.path, content)}
                  onblur={() => {
                    if (prefs?.saveMode === 'auto') void autosaver.flush()
                  }}
                  onescape={() => (ui.zen ? ui.toggleZen() : sheetsEl?.focus())}
                  onfocus={() => focusedPart(part.path)}
                  onedge={run.open.parts.length > 1 ? (d) => crossEdge(part.path, d) : undefined}
                  onselection={(text) => (run.selectedText = text)}
                  onsection={(heading) => outline.moved(part.path, heading)}
                  onfind={(action) => (action === 'next' || action === 'previous' ? findBar?.next(action === 'next' ? 1 : -1) : find.open(undefined, action === 'replace'))}
                  focusMode={ui.focusMode}
                  typewriter={ui.typewriter}
                  lineNumbers={ui.lineNumbers}
                  smartTypography={prefs?.smartTypography}
                  autoClose={prefs?.autoCloseBrackets}
                  hideMarkers={prefs?.hideMarkers}
                  focusScope={prefs?.focusScope}
                  typewriterAt={prefs?.typewriterPosition}
                  foldKey={part.path}
                  autofocus={focusEditor && part.path === sel.paths[0]}
                  titles={sheetTitles}
                  onwiki={(target) => void creation.follow(target)}
                />
              </div>
            {/each}
          </div>
        {/key}
      {:else if sel.paths.length > 1}
        <p class="placeholder">{sel.paths.length} Sheets Selected</p>
      {:else}
        <p class="placeholder">No Sheet Selected</p>
      {/if}
      </div>
      {#if run.open && prefs?.showWordCount !== false}
        <StatusBar text={run.text} selected={run.selectedText} groupWords={words.total} />
      {/if}
      {#if ui.outlineOpen && !ui.zen}
        <div class="outline-slot"><Outline entries={outline.entries} current={outline.current} onpick={outline.goTo} backlinks={outline.backlinks} onbacklink={(p) => void revealSheet(p)} /></div>
      {/if}
    </section>
  </div>
{/if}

<Toast {notice} {info} ondismiss={() => (notice = '')} />

{#if question}
  <ConfirmDialog title={question.title} body={question.body} yes={question.yes} onyes={() => question?.answer(true)} oncancel={() => question?.answer(false)} />
{/if}

{#if preferencesOpen && prefs}
  <Preferences
    view={prefs}
    {themes}
    onrefreshthemes={refreshThemes}
    onchange={(patch) => void window.api.setView(patch)}
    onclose={() => (preferencesOpen = false)}
  />
{/if}

{#if palette}
  <CommandPalette
    commands={templatesOnly ? paletteCommands.filter(isTemplateCommand) : paletteCommands}
    label={templatesOnly ? 'New sheet from template' : 'Command palette'}
    placeholder={templatesOnly ? 'Choose a template…' : 'Type a command…'}
    empty={!templatesOnly
      ? 'No command matches'
      : creation.templates.length === 0
        ? 'No templates yet. Save a sheet with File ▸ Save Sheet as Template.'
        : 'No template matches'}
    onrun={runPaletteCommand}
    oncancel={closePalette}
  />
{/if}

{#if unsavedPrompt.current}
  <UnsavedDialog
    names={unsavedPrompt.current.names}
    what={unsavedPrompt.current.what}
    onsave={() => unsavedPrompt.answer('save')}
    ondiscard={() => unsavedPrompt.answer('discard')}
    oncancel={() => unsavedPrompt.answer('cancel')}
  />
{/if}

{#if recovery.current && !diskConflicts.current}
  {@const entry = recovery.current}
  <RecoveryDialog
    name={entry.path.slice(entry.path.lastIndexOf('/') + 1)}
    recovered={entry.text}
    disk={entry.disk}
    savedAt={entry.savedAt}
    missing={entry.missing === true}
    position={recovery.total - recovery.pending.length + 1}
    total={recovery.total}
    onrestore={() => void recovery.finish(true)}
    ondiscard={() => void recovery.finish(false)}
    onkeepboth={() => void recovery.keepBoth()}
  />
{/if}

{#if menus.current}
  {@const menu = menus.current}
  <ContextMenu
    x={menu.x}
    y={menu.y}
    items={menu.items}
    onchoose={(item) => {
      const pick = menu.onpick
      menus.close()
      pick(item)
    }}
    onclose={menus.close}
  />
{/if}

{#if keywords.current}
  <KeywordsDialog
    sheets={keywords.current}
    known={list.knownKeywords}
    onapply={(add, remove) => void keywords.apply(add, remove)}
    oncancel={keywords.close}
  />
{/if}

{#if unused.cleaning}
  <CleanUpImages images={unused.cleaning} onclean={(names) => void unused.clean(names)} oncancel={unused.close} />
{/if}

{#if diskConflicts.current}
  {@const clash = diskConflicts.current}
  <ConflictDialog
    name={clash.path.slice(clash.path.lastIndexOf('/') + 1)}
    mine={clash.mine}
    disk={clash.disk}
    onkeep={diskConflicts.keepMine}
    onuse={diskConflicts.useDisk}
    onmerge={diskConflicts.useMerged}
  />
{/if}

{#if conflicts.resolving}
  <ConflictCopyDialog
    original={conflicts.resolving.original}
    copy={conflicts.resolving.copy}
    position={conflicts.skipped.length + 1}
    total={conflicts.skipped.length + conflicts.remaining.length}
    onresolve={(text) => void conflicts.resolve(text)}
    onskip={conflicts.skip}
    oncancel={conflicts.cancel}
  />
{/if}

{#if quickOpening && library}
  <QuickOpen items={listSheets(library.tree)} onpick={revealSheet} oncancel={closeQuick} />
{/if}

{#if exporter.preview}
  <ExportPreview
    title={exporter.preview.title}
    html={exporter.preview.html}
    sheets={exporter.preview.sheets}
    imageBytes={exporter.preview.imageBytes}
    saving={exporter.saving}
    onsave={exporter.save}
    onsavepdf={exporter.savePdf}
    onsavemarkdown={exporter.saveMarkdown}
    onsavedocx={exporter.saveDocx}
    onsaveepub={exporter.saveEpub}
    onclose={exporter.close}
  />
{/if}

{#if move.current}
  <MovePicker
    heading={move.current.heading}
    targets={move.current.targets}
    onpick={move.pick}
    oncancel={move.close}
  />
{/if}

<style>
  .layout {
    height: 100%;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
  }
  .sidebar {
    display: grid;
    grid-template-columns: var(--library-w) var(--sheets-w);
    position: relative;
    min-width: 0;
    min-height: 0;
  }
  .layout.collapsed {
    grid-template-columns: minmax(0, 1fr);
  }
  /* A hairline between sidebar, sheet list and editor, like the one between sheet groups. */
  .sidebar :global(.library),
  .sidebar :global(.sheets) {
    border-right: 1px solid var(--border);
    box-sizing: border-box;
  }
  .layout.no-sheets :global(.sheets) {
    display: none;
  }
  .layout.no-sheets .sidebar {
    grid-template-columns: var(--library-w);
  }
  .layout.no-library .sidebar {
    grid-template-columns: var(--sheets-w);
  }
  .layout.no-library.no-sheets .sidebar {
    grid-template-columns: 0;
  }
  /* Only the library hidden: it floats over the editor until it is peeked at. */
  .layout.no-library :global(.library) {
    position: fixed;
    inset: 0 auto 0 0;
    width: var(--library-w);
    z-index: 30;
    transform: translateX(-101%);
    transition: transform 140ms ease-out;
  }
  .layout.no-library .sidebar.peek :global(.library) {
    transform: none;
    box-shadow: 4px 0 24px rgb(0 0 0 / 0.25);
  }
  /* The sheet list is pushed along to the right, so the library sits beside it. */
  .layout.no-library :global(.sheets) {
    position: relative;
    z-index: 29;
    transition: transform 140ms ease-out;
  }
  .layout.no-library .sidebar.peek :global(.sheets) {
    transform: translateX(var(--library-w));
    box-shadow: 4px 0 24px rgb(0 0 0 / 0.25);
  }
  /* Collapsed, the sidebar floats over the editor, off screen until it is peeked at. */
  .layout.collapsed .sidebar {
    position: fixed;
    inset: 0 auto 0 0;
    width: calc(var(--library-w) + var(--sheets-w));
    z-index: 30;
    transform: translateX(-101%);
    transition: transform 140ms ease-out;
    box-shadow: none;
  }
  .layout.collapsed .sidebar.peek,
  .layout.collapsed .sidebar:has(:global(:focus-visible)) {
    transform: none;
    box-shadow: 4px 0 24px rgb(0 0 0 / 0.25);
  }
  /* A strip over the hairline that can be dragged to resize the list on its left. */
  .resize {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 7px;
    z-index: 5;
    cursor: col-resize;
  }
  .resize::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3px;
    width: 2px;
    background: var(--accent);
    opacity: 0;
    transition: opacity 120ms ease-out 150ms;
  }
  .resize:hover::after {
    opacity: 0.5;
  }
  :global(body.resizing-panes) {
    cursor: col-resize;
    user-select: none;
  }
  .edge {
    position: fixed;
    inset: 0 auto 0 0;
    width: 6px;
    z-index: 29;
  }
  .placeholder.error {
    place-items: unset;
    place-content: center;
    justify-items: center;
    gap: 10px;
    color: var(--danger, #d44);
    pointer-events: auto;
    user-select: text;
  }
  .placeholder.error small {
    font-size: calc(14px * var(--ui-scale, 1));
    font-weight: 400;
    color: var(--muted);
  }
  .editor {
    min-width: 0;
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: var(--topbar-height) auto minmax(0, 1fr);
    overflow: hidden;
  }
  /* Nothing to show: a quiet message in the middle of the pane, under the tool row. */
  .placeholder {
    position: absolute;
    inset: var(--topbar-height) 0 0 0;
    display: grid;
    place-items: center;
    margin: 0;
    padding: 0 24px 10vh;
    color: var(--faint);
    font-size: calc(30px * var(--ui-scale, 1));
    font-weight: 300;
    text-align: center;
    user-select: none;
    pointer-events: none;
  }
  /* Distraction-free: the tool row floats over the top edge and appears on hover. */
  .layout.zen .editor {
    grid-template-rows: 0 0 minmax(0, 1fr);
  }
  .layout.zen .scroller {
    padding-top: 2.5rem;
  }
  .layout.zen :global(.editor-bar) {
    position: absolute;
    inset: 0 0 auto 0;
    height: var(--topbar-height);
    z-index: 5;
    background: var(--bg);
    opacity: 0;
    transition: opacity 160ms;
  }
  .layout.zen :global(.editor-bar):hover,
  .layout.zen :global(.editor-bar):focus-within {
    opacity: 1;
  }
  .layout.zen :global(.pill) {
    opacity: 0;
    transition: opacity 160ms;
  }
  .layout.zen :global(.pill:hover) {
    opacity: 1;
  }
  :global(.scrim) {
    position: fixed;
    inset: 0;
    z-index: 20;
  }
  :global(.style-menu) {
    position: absolute;
    top: 100%;
    left: 50%;
    transform: translateX(-50%);
    margin-top: 6px;
    z-index: 21;
    min-width: 200px;
    padding: 5px;
    border-radius: var(--radius-lg);
    background: var(--bg);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-popover);
  }
  :global(.style-menu hr) {
    border: none;
    border-top: 1px solid var(--border);
    margin: 4px 2px;
  }
  :global(.style-menu button) {
    display: flex;
    justify-content: space-between;
    gap: 18px;
    width: 100%;
    padding: 5px 9px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: calc(13px * var(--ui-scale, 1));
    text-align: left;
    cursor: default;
  }
  :global(.style-menu button:hover) {
    background: var(--hover);
  }
  :global(.style-menu button.current) {
    color: var(--accent);
    font-weight: 600;
  }
  :global(.style-menu kbd) {
    font: inherit;
    font-size: calc(12px * var(--ui-scale, 1));
    color: var(--muted);
  }
  .above {
    grid-column: 1;
    grid-row: 2;
    min-width: 0;
  }
  .scroller {
    grid-column: 1;
    grid-row: 3;
    position: relative;
    overflow-y: auto;
  }
  .outline-slot {
    grid-column: 2;
    grid-row: 1 / span 3;
    display: flex;
    min-height: 0;
  }
  .run {
    padding: 48px 0 var(--run-end-space, 40vh);
  }
  /* Typewriter scrolling needs room above the first line to centre it. */
  .run.typewriter {
    padding-top: 45vh;
  }
  /* Focus mode: the parts of a run that do not have the cursor fade out too. */
  .run.focus-mode:focus-within .part:not(:focus-within) {
    opacity: var(--dim-opacity, 0.3);
  }
  .part {
    transition: opacity 0.2s;
  }
  .seam {
    /* Lines up with the text column of the editors above and below. */
    width: calc(100% - 128px);
    max-width: calc(var(--editor-width, 46rem) - 128px);
    margin: 28px auto;
    border: none;
    border-top: 1px dashed var(--border);
  }
</style>
