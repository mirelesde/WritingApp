/*
 * Edit > Undo and Redo from the menu. The browser's own undo only knows about typing,
 * so a formatting command could not be undone from the menu. Instead the menu does what
 * the shortcut does: whatever has focus gets the key, and the editor (or a table cell)
 * handles it. A plain text box leaves it alone and gets the browser's undo.
 */
export function editHistory(direction: 'undo' | 'redo', mac: boolean): void {
  const redo = direction === 'redo'
  const y = redo && !mac
  const key = new KeyboardEvent('keydown', {
    key: y ? 'y' : 'z',
    code: y ? 'KeyY' : 'KeyZ',
    keyCode: y ? 89 : 90,
    metaKey: mac,
    ctrlKey: !mac,
    shiftKey: redo && mac,
    bubbles: true,
    cancelable: true
  })
  const target = document.activeElement ?? document.body
  if (target.dispatchEvent(key)) document.execCommand(direction)
}
