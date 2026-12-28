import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight'
import { describe, expect, it } from 'vitest'
import { commentSyntax } from './commentMark'

/** The text of every comment the editor's parser finds. */
function comments(doc: string): string[] {
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage, extensions: [commentSyntax] }) })
  const found: string[] = []
  ensureSyntaxTree(state, doc.length, 5000)!.iterate({
    enter: (node) => {
      if (node.name === 'Comment' || node.name === 'LineComment') found.push(doc.slice(node.from, node.to))
    }
  })
  return found
}

/** The text the editor would colour as a comment. */
function coloured(doc: string): string[] {
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage, extensions: [commentSyntax] }) })
  const found: string[] = []
  highlightTree(ensureSyntaxTree(state, doc.length, 5000)!, tagHighlighter([{ tag: tags.comment, class: 'c' }]), (from, to) =>
    found.push(doc.slice(from, to))
  )
  return found
}

describe('commentSyntax', () => {
  it('colours every kind of comment', () => {
    expect(coloured('%% one\n\ntwo ++three++\n\n<!-- four -->')).toEqual(['%% one', '++three++', '<!-- four -->'])
  })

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
