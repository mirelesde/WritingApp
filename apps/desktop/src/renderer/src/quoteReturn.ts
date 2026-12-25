import { syntaxTree } from '@codemirror/language'
import { Prec, type StateCommand } from '@codemirror/state'
import { keymap } from '@codemirror/view'

/** A line holding nothing but quote markers. */
const EMPTY_QUOTE = /^ {0,3}(?:>[ \t]*)+$/

/**
 * Return on an empty quote line leaves the quote, one level at a time, as it
 * does for an empty list item. The Markdown keymap waits for a second empty line.
 */
export const leaveEmptyQuote: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection
  if (ranges.length > 1 || !main.empty) return false
  const line = state.doc.lineAt(main.head)
  if (main.head !== line.to || !EMPTY_QUOTE.test(line.text)) return false
  // With more of the quote below, Return is only adding a line to it.
  if (line.number < state.doc.lines && /^ {0,3}>/.test(state.doc.line(line.number + 1).text)) return false
  let node = syntaxTree(state).resolveInner(line.from + line.text.indexOf('>'), 1)
  while (node.name !== 'Blockquote') {
    if (!node.parent) return false // a ">" in a code block is not a quote
    node = node.parent
  }
  const outer = line.text.slice(0, line.text.lastIndexOf('>'))
  // A blank line first, or what is typed next would still belong to the quote.
  const quotedAbove = line.number > 1 && /^ {0,3}>/.test(state.doc.line(line.number - 1).text)
  const insert = quotedAbove ? `${outer.trimEnd()}\n${outer}` : outer
  dispatch(
    state.update({
      changes: { from: line.from, to: line.to, insert },
      selection: { anchor: line.from + insert.length },
      scrollIntoView: true,
      userEvent: 'input'
    })
  )
  return true
}

/** Goes before the Markdown extension, whose own Return has the same precedence. */
export const quoteReturn = Prec.high(keymap.of([{ key: 'Enter', run: leaveEmptyQuote }]))
