import { stripComments } from './comments'
import { stripFootnotes } from './footnotes'
import { stripImages } from './images'
import type { GroupNode } from './library'

/** Reading speed used for the reading-time estimate, in words per minute. */
export const WORDS_PER_MINUTE = 230

export interface TextStats {
  words: number
  /** Characters including spaces, not counting line breaks. */
  characters: number
  /** Whole minutes to read at an average pace; 0 for empty text. */
  minutes: number
}

// A list number, or a task box, at the start of a line, inside any quote marks.
const LIST_MARKS = /^([\t ]*(?:>[\t ]*)*)(?:(?:\d{1,9}[.)]|[-*+])[\t ]+\[[ xX]\](?=\s|$)|\d{1,9}[.)](?=\s|$))/
const LINK_DEFINITION = /^ {0,3}\[[^\]^]+\]:[\t ]+(?:<[^>]*>|\S+)(?:[\t ]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[\t ]*$/
const FENCE = /^[\t ]*(?:>[\t ]*)*(`{3,}|~{3,})/

/**
 * Drops the Markdown that has letters or digits in it but is not prose: list numbers, task boxes,
 * the language after a code fence and link definitions. Lines inside code are left as they are.
 */
function stripSyntax(text: string): string {
  let fence = ''
  return text
    .split('\n')
    .map((line) => {
      const mark = FENCE.exec(line)?.[1]
      if (fence) {
        if (mark?.startsWith(fence) && line.trimEnd().endsWith(mark)) fence = ''
        return line
      }
      if (mark) {
        fence = mark
        return ''
      }
      return LINK_DEFINITION.test(line) ? '' : line.replace(LIST_MARKS, '$1')
    })
    .join('\n')
}

/**
 * Counts what a writer would call words: runs of non-space characters that
 * contain a letter or a digit, so a lone `#`, `-`, `>` or `---` does not count.
 */
export function countWords(text: string): number {
  let count = 0
  for (const token of stripSyntax(stripImages(stripFootnotes(stripComments(text)))).split(/\s+/)) {
    if (/[\p{L}\p{N}]/u.test(token)) count++
  }
  return count
}

export function textStats(text: string): TextStats {
  const words = countWords(text)
  text = stripFootnotes(stripComments(text))
  return {
    words,
    characters: [...text.replace(/[\r\n]/g, '')].length,
    minutes: words === 0 ? 0 : Math.max(1, Math.round(words / WORDS_PER_MINUTE)),
  }
}

/** Total words in every sheet of a group, including its sub-groups, as the loaded tree counted them. */
export function groupWordCount(group: GroupNode): number {
  let total = 0
  for (const child of group.children) total += child.kind === 'group' ? groupWordCount(child) : child.words
  return total
}
