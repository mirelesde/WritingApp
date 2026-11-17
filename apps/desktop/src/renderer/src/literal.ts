import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { findMath } from '@writingapp/core'

/** True when `pos` is inside a code block or a `$$` formula, where text is taken as typed. */
export function inLiteral(state: EditorState, pos: number): boolean {
  for (let node = syntaxTree(state).resolveInner(pos, -1) as { name: string; parent: unknown } | null; node; node = node.parent as typeof node) {
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return true
  }
  const text = state.doc.toString()
  if (!text.includes('$$')) return false
  return findMath(text).some((m) => m.block && pos > m.from && pos < m.to)
}
