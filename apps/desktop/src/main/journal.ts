import { promises as nodeFs } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

/** Unsaved text found after a crash or a failed save: the sheet it belongs to and how it differs from the file. */
export interface RecoveredSheet {
  path: string
  /** The text that was in the editor. */
  text: string
  /** What the file holds now. */
  disk: string
  /** When the text was journaled, in ms since 1970. */
  savedAt: number
  /** The sheet's file is gone (deleted, renamed or moved), so `disk` is empty and restoring recreates it. */
  missing?: boolean
}

interface Entry {
  version: 1
  root: string
  path: string
  text: string
  savedAt: number
}

/**
 * A safety net for text that has not reached its file yet. The editor puts its
 * unsaved text here a moment after each change and clears it once the file is
 * written, so whatever is still here at the next launch was lost to a crash,
 * a power cut or a write that kept failing.
 *
 * A window that puts text here holds it until it is cleared or the window is
 * released (crashed or closed). Held text is still in flight, so it is not offered.
 */
export function createJournal(
  dir: string,
  log?: (what: string, error: unknown) => void
): {
  put(root: string, path: string, text: string, owner?: number): Promise<void>
  /** Gives up everything `owner` holds, so it is offered back. */
  release(owner: number): void
  clear(path: string): Promise<void>
  /** Entries for `root` whose text differs from the file and that no window holds. Matching ones are deleted. */
  pending(root: string): Promise<RecoveredSheet[]>
} {
  // Operations on one sheet run in order, so a late write cannot undo a clear.
  const queues = new Map<string, Promise<unknown>>()
  const held = new Map<string, number>()
  const fileFor = (path: string): string => join(dir, `${createHash('sha1').update(path).digest('hex')}.json`)

  function inOrder<T>(path: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(path) ?? Promise.resolve()).then(task, task)
    const tail = run.catch(() => undefined)
    queues.set(path, tail)
    void tail.then(() => queues.get(path) === tail && queues.delete(path))
    return run
  }

  return {
    put: (root, path, text, owner) => {
      if (owner !== undefined) held.set(path, owner)
      return inOrder(path, async () => {
        await nodeFs.mkdir(dir, { recursive: true })
        const file = fileFor(path)
        const entry: Entry = { version: 1, root, path, text, savedAt: Date.now() }
        await nodeFs.writeFile(`${file}.tmp`, JSON.stringify(entry), 'utf8')
        await nodeFs.rename(`${file}.tmp`, file)
      })
    },

    release: (owner) => {
      for (const [path, by] of held) if (by === owner) held.delete(path)
    },

    clear: (path) => {
      held.delete(path)
      return inOrder(path, () => nodeFs.rm(fileFor(path), { force: true }))
    },

    async pending(root) {
      const found: RecoveredSheet[] = []
      let names: string[]
      try {
        names = await nodeFs.readdir(dir)
      } catch {
        return found
      }
      for (const name of names.filter((n) => n.endsWith('.json'))) {
        const file = join(dir, name)
        try {
          const entry = JSON.parse(await nodeFs.readFile(file, 'utf8')) as Partial<Entry>
          if (entry.version !== 1 || typeof entry.path !== 'string' || typeof entry.text !== 'string') {
            await nodeFs.rm(file, { force: true })
            continue
          }
          if (entry.root !== root || held.has(entry.path)) continue // another library's, or in flight
          let disk: string | undefined
          try {
            disk = await nodeFs.readFile(entry.path, 'utf8')
          } catch {
            // The sheet is gone or was renamed. The text is still the user's work,
            // so it is offered back (as a new sheet) unless it is empty.
          }
          if (disk === entry.text || (disk === undefined && entry.text.trim() === '')) {
            await nodeFs.rm(file, { force: true })
            continue
          }
          found.push({
            path: entry.path,
            text: entry.text,
            disk: disk ?? '',
            savedAt: entry.savedAt ?? 0,
            ...(disk === undefined ? { missing: true } : {})
          })
        } catch (e) {
          log?.(`discarding an unreadable recovery file ${name}`, e)
          await nodeFs.rm(file, { force: true })
        }
      }
      return found.sort((a, b) => a.savedAt - b.savedAt)
    }
  }
}
