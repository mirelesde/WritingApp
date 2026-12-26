import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type KeyBinding, type ViewUpdate } from '@codemirror/view'

const hang = Decoration.mark({ class: 'cm-hang' })
const gap = Decoration.mark({ class: 'cm-hang-gap' })
/** A heading's marks while they stay in the line: body-sized, not hung. */
const inline = Decoration.mark({ class: 'cm-hmark' })
const hangRule = Decoration.mark({ class: 'cm-hang cm-hang-rule' })

/**
 * Tags the `#` characters of a heading, and the spaces after them (and the dashes of a
 * `---` separator), so the
 * stylesheet can hang the hashes in the left margin and keep the heading
 * text flush with the body text. Without the `hang-marks` class on the page
 * they are plain text and nothing changes.
 */
export const headingMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = this.build(view)
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged || syntaxTree(update.state) !== syntaxTree(update.startState)) {
        this.decorations = this.build(update.view)
      }
    }
    build(view: EditorView): DecorationSet {
      const builder = new RangeSetBuilder<Decoration>()
      const { state } = view
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(state).iterate({
          from,
          to,
          enter(node) {
            if (node.name === 'HorizontalRule') {
              // A --- separator: its dashes hang in the margin, like the hashes of a heading.
              builder.add(node.from, node.to, hangRule)
              return
            }
            if (node.name !== 'HeaderMark') return
            if (!/^ATXHeading/.test(node.node.parent?.name ?? '')) return
            const line = state.doc.lineAt(node.from)
            let end = node.to
            while (end < line.to && state.sliceDoc(end, end + 1) === ' ') end++
            // While the cursor is among the marks, or the heading has no text yet, they
            // stay in the line so typing and moving through them behaves normally.
            const head = state.selection.main.head
            const editing = view.hasFocus && head >= line.from && head < end && head <= line.to
            if (end === node.to || editing) {
              builder.add(node.from, node.to, inline)
              return
            }
            builder.add(node.from, node.to, hang)
            builder.add(node.to, end, gap)
          }
        })
      }
      return builder.finish()
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

/*
 * CodeMirror finds the start of a line by looking at the left edge of the text, which
 * with hung marks falls among them (between the two hashes of `##`). When that is where
 * it lands, go to the real start instead.
 */
function lineStart(view: EditorView, extend: boolean): boolean {
  const range = view.state.selection.main
  const line = view.state.doc.lineAt(range.head)
  const marks = /^(#{1,6} +|-{3,})/.exec(line.text)?.[0].length ?? 0
  const found = view.moveToLineBoundary(range, false).head - line.from
  // Past the marks means a later row of a wrapped heading, which the usual command handles.
  if (found <= 0 || found > marks) return false
  view.dispatch({
    selection: { anchor: extend ? range.anchor : line.from, head: line.from },
    scrollIntoView: true,
    userEvent: 'select'
  })
  return true
}

const toStart = (view: EditorView): boolean => lineStart(view, false)
const selectToStart = (view: EditorView): boolean => lineStart(view, true)

export const headingLineStartKeymap: readonly KeyBinding[] = [
  { key: 'Home', run: toStart, shift: selectToStart },
  { mac: 'Cmd-ArrowLeft', run: toStart, shift: selectToStart }
]
