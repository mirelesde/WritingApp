import { ensureSyntaxTree } from '@codemirror/language'
import { type Line, ChangeSet, EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state'
import type { Command } from '@codemirror/view'

/** Counts the `marker` characters in a row ending at `pos`, going back. */
function runBefore(state: EditorState, pos: number, marker: string): number {
  let n = 0
  while (pos - n > 0 && state.sliceDoc(pos - n - 1, pos - n) === marker) n++
  return n
}

/** Counts the `marker` characters in a row starting at `pos`. */
function runAfter(state: EditorState, pos: number, marker: string): number {
  let n = 0
  while (pos + n < state.doc.length && state.sliceDoc(pos + n, pos + n + 1) === marker) n++
  return n
}

/** True if a run of `run` stars contains emphasis of `width` (1 = italic, 2 = bold). */
const hasLevel = (run: number, width: number): boolean =>
  width === 1 ? run === 1 || run === 3 : run >= 2

/** Block markers at the start of a line that emphasis must stay clear of: headings, quotes, list items. */
const BLOCK_PREFIX = /^\s*(#{1,6}\s+|>\s?|[-+*]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/

/**
 * The stretches of a selection that emphasis goes around: one per line, without
 * the spaces, line breaks and list or heading markers at their edges, because
 * emphasis cannot touch whitespace or run across a blank line.
 */
function emphasisSegments(state: EditorState, from: number, to: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  for (let pos = from; pos <= to; ) {
    const line = state.doc.lineAt(pos)
    let start = Math.max(from, line.from)
    const end = Math.min(to, line.to)
    if (start === line.from) start += BLOCK_PREFIX.exec(line.text)?.[0].length ?? 0
    const text = state.sliceDoc(start, Math.max(start, end))
    const lead = text.length - text.trimStart().length
    const trimmed = text.trim()
    if (trimmed !== '') out.push({ from: start + lead, to: start + lead + trimmed.length })
    pos = line.to + 1
  }
  return out
}

/** How a stretch is wrapped in `width` stars: around the outside, inside its ends, or not at all. */
function wrapping(state: EditorState, from: number, to: number, width: number): 'outside' | 'inside' | 'none' {
  const outside = Math.min(runBefore(state, from, '*'), runAfter(state, to, '*'))
  if (outside >= width && hasLevel(outside, width)) return 'outside'
  const text = state.sliceDoc(from, to)
  const inside = Math.min(/^\*+/.exec(text)?.[0].length ?? 0, /\*+$/.exec(text)?.[0].length ?? 0)
  if (inside >= width && hasLevel(inside, width) && text.length > 2 * width) return 'inside'
  return 'none'
}

/**
 * Toggles `*` (italic, width 1) or `**` (bold, width 2) around the selection
 * (each line of it, without the spaces at its edges), or around the word at the
 * cursor, or inserts an empty pair. Pressing it again takes the marks off.
 */
export function toggleEmphasis(state: EditorState, width: 1 | 2): TransactionSpec {
  const mark = '*'.repeat(width)
  const range = state.selection.main
  let { from, to } = range

  if (range.empty) {
    const word = state.wordAt(from)
    if (!word) {
      return {
        changes: { from, insert: mark + mark },
        selection: EditorSelection.cursor(from + width),
        userEvent: 'input'
      }
    }
    ;({ from, to } = word)
  }

  const segments = emphasisSegments(state, from, to)
  if (segments.length === 0) {
    return {
      changes: { from: range.from, insert: mark + mark },
      selection: EditorSelection.cursor(range.from + width),
      userEvent: 'input'
    }
  }
  const kinds = segments.map((s) => wrapping(state, s.from, s.to, width))
  const removing = kinds.every((k) => k !== 'none')
  const changes: { from: number; to?: number; insert?: string }[] = []
  segments.forEach((s, i) => {
    if (removing) {
      if (kinds[i] === 'outside') changes.push({ from: s.from - width, to: s.from }, { from: s.to, to: s.to + width })
      else changes.push({ from: s.from, to: s.from + width }, { from: s.to - width, to: s.to })
    } else if (kinds[i] === 'none') {
      changes.push({ from: s.from, insert: mark }, { from: s.to, insert: mark })
    }
  })
  const set = ChangeSet.of(changes, state.doc.length)
  return {
    changes: set,
    selection: EditorSelection.range(set.mapPos(segments[0]!.from, 1), set.mapPos(segments[segments.length - 1]!.to, -1)),
    userEvent: 'input'
  }
}

/** True if `text` is a web address worth using as a link target. */
const looksLikeUrl = (text: string): boolean => /^(https?:\/\/|www\.|mailto:)\S+$/i.test(text.trim())

/**
 * Turns the selection into a link: `[text](url)` with `url` selected for
 * typing. A selected web address becomes the target, with the cursor in the
 * label. With nothing selected it inserts `[](url)`, cursor in the label.
 */
export function insertLink(state: EditorState): TransactionSpec {
  const { from, to } = state.selection.main
  const text = state.sliceDoc(from, to)

  if (text !== '' && !looksLikeUrl(text)) {
    const urlFrom = from + text.length + 3
    return {
      changes: { from, to, insert: `[${text}](url)` },
      selection: EditorSelection.range(urlFrom, urlFrom + 3),
      userEvent: 'input'
    }
  }
  if (text !== '') {
    return {
      changes: { from, to, insert: `[](${text.trim()})` },
      selection: EditorSelection.cursor(from + 1),
      userEvent: 'input'
    }
  }
  return {
    changes: { from, insert: '[](url)' },
    selection: EditorSelection.cursor(from + 1),
    userEvent: 'input'
  }
}

/** The inline comment around the range, in either form. */
function commentAt(state: EditorState, from: number, to: number): { from: number; to: number } | null {
  const tree = ensureSyntaxTree(state, state.doc.length, 200)
  if (!tree) return null
  let found: { from: number; to: number } | null = null
  tree.iterate({
    from,
    to,
    enter(node) {
      if (
        (node.name === 'Comment' || node.name === 'CommentBlock' || node.name === 'LineComment') &&
        node.from <= from &&
        node.to >= to
      ) {
        found = { from: node.from, to: node.to }
      }
    }
  })
  return found
}

/** Takes the `++` marks, or an HTML comment's and one space inside each, off the comment at `range`. */
function unwrapComment(state: EditorState, range: { from: number; to: number }): TransactionSpec {
  const text = state.sliceDoc(range.from, range.to)
  const html = text.startsWith('<!--')
  const open = !html ? 2 : text.startsWith('<!-- ') ? 5 : 4
  const close = !html ? 2 : text.endsWith(' -->') ? 4 : 3
  return {
    changes: [
      { from: range.from, to: range.from + open },
      { from: range.to - close, to: range.to }
    ],
    selection: EditorSelection.range(range.from, range.to - open - close),
    userEvent: 'input'
  }
}

/** The indentation and `%%` that make a line a comment. */
const COMMENT_LINE = /^(\s*)%%[ \t]?/

/**
 * Comments text out, or brings it back. Part of a line becomes `++text++`;
 * with nothing selected, or whole lines selected, each line starts with `%%`.
 * With the cursor or selection in a comment, the comment comes off.
 */
export function toggleComment(state: EditorState): TransactionSpec | null {
  const range = state.selection.main
  const first = state.doc.lineAt(range.from)
  // A selection ending at the start of a line does not take that line in.
  let last = state.doc.lineAt(range.to)
  if (last.number > first.number && range.to === last.from) last = state.doc.line(last.number - 1)
  const lines: Line[] = []
  for (let n = first.number; n <= last.number; n++) lines.push(state.doc.line(n))
  const filled = lines.filter((line) => line.text.trim() !== '')

  if (filled.length > 0 && filled.every((line) => COMMENT_LINE.test(line.text))) {
    const changes = filled.map((line) => {
      const [whole, indent] = COMMENT_LINE.exec(line.text)!
      return { from: line.from + indent!.length, to: line.from + whole.length }
    })
    const set = state.changes(changes)
    return { changes: set, selection: state.selection.map(set), userEvent: 'input' }
  }
  const existing = commentAt(state, range.from, range.to)
  if (existing) return unwrapComment(state, existing)

  const selected = state.sliceDoc(range.from, range.to)
  const trimmed = selected.trim()
  if ((trimmed.startsWith('<!--') && trimmed.endsWith('-->')) || /^\+\+[^\n]*\+\+$/.test(trimmed)) {
    const start = range.from + (selected.length - selected.trimStart().length)
    return unwrapComment(state, { from: start, to: start + trimmed.length })
  }

  const wholeLine = range.from <= first.from + (first.text.length - first.text.trimStart().length) && range.to >= first.to
  if (!range.empty && first.number === last.number && !wholeLine) {
    if (trimmed === '' || trimmed.includes('++')) return null
    // The marks hug the text, or they would not read as a comment.
    const from = range.from + (selected.length - selected.trimStart().length)
    return {
      changes: { from, to: from + trimmed.length, insert: `++${trimmed}++` },
      selection: EditorSelection.range(from + 2, from + 2 + trimmed.length),
      userEvent: 'input'
    }
  }

  const targets = filled.length > 0 ? filled : [first]
  const set = state.changes(
    targets.map((line) => ({ from: line.from + (line.text.length - line.text.trimStart().length), insert: '%% ' }))
  )
  return {
    changes: set,
    selection: EditorSelection.create([
      EditorSelection.range(set.mapPos(range.anchor, 1), set.mapPos(range.head, 1))
    ]),
    userEvent: 'input'
  }
}

function asCommand(spec: (state: EditorState) => TransactionSpec): Command {
  return (view) => {
    view.dispatch(spec(view.state))
    return true
  }
}

export const toggleBold: Command = asCommand((s) => toggleEmphasis(s, 2))
export const toggleItalic: Command = asCommand((s) => toggleEmphasis(s, 1))
export const linkCommand: Command = asCommand(insertLink)
export const commentCommand: Command = (view) => {
  const spec = toggleComment(view.state)
  if (!spec) return false
  view.dispatch(spec)
  return true
}

/** Keyboard shortcuts for the formatting commands. */
export const formattingKeymap = [
  { key: 'Mod-b', run: toggleBold },
  { key: 'Mod-i', run: toggleItalic },
  { key: 'Mod-k', run: linkCommand },
  { key: 'Mod-/', run: commentCommand }
]

/** A paragraph break at the cursor: a blank line, replacing any selected text. */
export function insertParagraphBreak(state: EditorState): TransactionSpec {
  const range = state.selection.main
  return {
    changes: { from: range.from, to: range.to, insert: '\n\n' },
    selection: { anchor: range.from + 2 },
    scrollIntoView: true,
    userEvent: 'input'
  }
}
