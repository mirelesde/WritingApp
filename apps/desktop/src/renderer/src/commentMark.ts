import type { MarkdownConfig } from '@lezer/markdown'
import { tags } from '@lezer/highlight'
import { INLINE_COMMENT } from '@inkwright/core'

const AT_POSITION = new RegExp(INLINE_COMMENT, 'uy')

/**
 * Ulysses comments for the editor's parser: `++inline++` and `%%` lines.
 * `%%` lines need a node of their own: the content of an HTML `CommentBlock`
 * is handed to the HTML highlighter, which would show them as plain text.
 */
export const commentSyntax: MarkdownConfig = {
  defineNodes: [{ name: 'LineComment', block: true, style: tags.comment }],
  parseBlock: [
    {
      name: 'CommentLine',
      parse(cx, line) {
        if (line.next !== 37 || line.text.charCodeAt(line.pos + 1) !== 37) return false
        cx.addElement(cx.elt('LineComment', cx.lineStart + line.pos, cx.lineStart + line.text.length))
        cx.nextLine()
        return true
      },
      // A comment line ends the paragraph above it.
      endLeaf: (_cx, line) => line.next === 37 && line.text.charCodeAt(line.pos + 1) === 37,
      before: 'SetextHeading'
    }
  ],
  parseInline: [
    {
      name: 'InlineComment',
      parse(cx, next, pos) {
        if (next !== 43 || cx.char(pos + 1) !== 43) return -1
        // One character before, so the pattern can look behind the opening marks.
        const from = Math.max(cx.offset, pos - 1)
        AT_POSITION.lastIndex = pos - from
        const match = AT_POSITION.exec(cx.slice(from, cx.end))
        return match ? cx.addElement(cx.elt('Comment', pos, pos + match[0].length)) : -1
      }
    }
  ]
}
