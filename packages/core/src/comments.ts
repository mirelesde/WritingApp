/**
 * Commented-out text, written the way Ulysses writes it: `++like this++`
 * inside a line, or `%%` at the start of a line for the whole line. HTML
 * comments (`<!-- like this -->`), the earlier form, still count. A comment
 * shows dimmed in the editor and is left out of exports and word counts.
 */

/**
 * The inside of `++…++`. The marks must hug their text and stand clear of
 * words on the outside, so `C++` and `x++ + ++y` stay ordinary text.
 */
export const INLINE_COMMENT = String.raw`(?<![\p{L}\p{N}+\\])\+\+(?![\s+])[^\n]*?(?<![\s+\\])\+\+(?![\p{L}\p{N}+])`

const HTML = String.raw`<!--[\s\S]*?-->`
/** A code span, matched first so that marks inside it are left alone. */
const CODE_SPAN = '(?<!`)(`+)(?!`)[^\\n]*?(?<!`)\\1(?!`)'

const WHOLE_LINE = /^[ \t]*(?:%%[^\n]*(?:\n|$)|<!--[\s\S]*?-->[ \t]*(?:\r?\n|$))/gm
const INLINE = new RegExp(`${CODE_SPAN}|${HTML}|${INLINE_COMMENT}`, 'gu')

/** True for a line that opens or closes a fenced code block. */
const FENCE = /^ {0,3}(```|~~~)/

const mightHaveComments = (text: string): boolean =>
  text.includes('<!--') || text.includes('++') || text.includes('%%')

/** Applies `change` to the runs of text between fenced code blocks. */
function outsideFences(text: string, change: (run: string) => string): string {
  const out: string[] = []
  let outside: string[] = []
  let fence: string | null = null

  const flush = (): void => {
    if (outside.length === 0) return
    out.push(change(outside.join('')))
    outside = []
  }

  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const marker = FENCE.exec(line)?.[1]
    if (fence === null && marker) {
      flush()
      fence = marker
      out.push(line)
    } else if (fence !== null) {
      out.push(line)
      if (marker === fence) fence = null
    } else {
      outside.push(line)
    }
  }
  flush()
  return out.join('')
}

/**
 * The text without its comments. Comments inside code are code, so they
 * stay. A comment on a line of its own takes the whole line with it.
 */
export function stripComments(text: string): string {
  if (!mightHaveComments(text)) return text
  return outsideFences(text, (run) =>
    run.replace(WHOLE_LINE, '').replace(INLINE, (match, ticks: string | undefined) => (ticks ? match : ''))
  )
}

/**
 * The text with every comment blanked out but the same length, so offsets
 * still point at the same places in the original. Line breaks are kept.
 */
export function maskComments(text: string): string {
  if (!mightHaveComments(text)) return text
  const blank = (match: string): string => match.replace(/[^\r\n]/g, ' ')
  return outsideFences(text, (run) =>
    run
      .replace(/^[ \t]*%%[^\n]*/gm, blank)
      .replace(INLINE, (match, ticks: string | undefined) => (ticks ? match : blank(match)))
  )
}
