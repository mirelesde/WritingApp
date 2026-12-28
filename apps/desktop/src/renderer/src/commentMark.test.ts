import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { commentSyntax } from './commentMark'

/** The text of every comment the editor's parser finds. */
function comments(doc: string): string[] {
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage, extensions: [commentSyntax] }) })
  const found: string[] = []
  ensureSyntaxTree(state, doc.length, 5000)!.iterate({
    enter: (node) => {
      if (node.name === 'Comment' || node.name === 'CommentBlock') found.push(doc.slice(node.from, node.to))
    }
  })
  return found
}

describe('commentSyntax', () => {
  it('finds inline comments and comment lines', () => {
    expect(comments('one ++two++ three\n%% four\n\n++five++')).toEqual(['++two++', '%% four', '++five++'])
  })

  it('ends the paragraph above a comment line', () => {
    expect(comments('text\n%% note\nmore')).toEqual(['%% note'])
  })

  it('leaves plus signs, percent signs and code alone', () => {
    expect(comments('C++ and D++, `++x++`, 50%%\n\n```\n%% code\n```')).toEqual([])
  })
})
