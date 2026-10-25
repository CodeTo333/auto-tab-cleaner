import type { Motion } from '../core'
import { useStore, type State } from '../store/store'

export interface Binding {
  /** Key sequence, e.g. "j", "gg", "<C-r>". */
  keys: string
  desc: string
  group: 'Move' | 'Notes' | 'View' | 'History'
  /** Only meaningful in the tree view. */
  treeOnly?: boolean
  run(s: State, count: number | undefined): void
}

const motion = (m: Motion) => (s: State, count: number | undefined) => s.nav(m, count)
const withCursor = (fn: (s: State, id: string) => void) => (s: State) => {
  if (s.selectedId) fn(s, s.selectedId)
  else s.nav('down') // first press just places the cursor
}

export const BINDINGS: Binding[] = [
  { keys: 'h', desc: 'One column left (the note you came from, else a parent)', group: 'Move', treeOnly: true, run: motion('left') },
  { keys: 'l', desc: 'One column right (a child if one is there)', group: 'Move', treeOnly: true, run: motion('right') },
  { keys: 'j', desc: 'Down the column (across trees)', group: 'Move', treeOnly: true, run: motion('down') },
  { keys: 'k', desc: 'Up the column (across trees)', group: 'Move', treeOnly: true, run: motion('up') },
  { keys: 'J', desc: 'Next note with the same parent', group: 'Move', treeOnly: true, run: motion('siblingDown') },
  { keys: 'K', desc: 'Previous note with the same parent', group: 'Move', treeOnly: true, run: motion('siblingUp') },
  { keys: 'gg', desc: 'Top of the column ([count]gg: count-th)', group: 'Move', treeOnly: true, run: motion('first') },
  { keys: 'G', desc: 'Bottom of the column ([count]G: count-th)', group: 'Move', treeOnly: true, run: motion('last') },
  { keys: '}', desc: 'Next tree', group: 'Move', treeOnly: true, run: motion('nextTree') },
  { keys: '{', desc: 'Previous tree', group: 'Move', treeOnly: true, run: motion('prevTree') },
  { keys: 'zz', desc: 'Center on the cursor', group: 'Move', treeOnly: true, run: (s) => s.centerCursor() },

  { keys: 'Enter', desc: 'Edit the note (focus its title)', group: 'Notes', run: withCursor((s) => s.openPanel(true)) },
  { keys: 'i', desc: 'Edit the note', group: 'Notes', run: withCursor((s) => s.openPanel(true)) },
  { keys: 'x', desc: 'Toggle done', group: 'Notes', run: withCursor((s, id) => s.toggleDone(id)) },
  {
    keys: 'o',
    desc: 'New note to the right (child in this direction)',
    group: 'Notes',
    treeOnly: true,
    run: withCursor((s, id) => void s.newLinkedNote(id, s.direction === 'flow' ? 'after' : 'dependency')),
  },
  {
    keys: 'O',
    desc: 'New note to the left (parent in this direction)',
    group: 'Notes',
    treeOnly: true,
    run: withCursor((s, id) => void s.newLinkedNote(id, s.direction === 'flow' ? 'dependency' : 'after')),
  },
  { keys: 'n', desc: 'New unlinked note', group: 'Notes', run: (s) => void s.newNote() },
  {
    keys: 'a',
    desc: 'Link an existing note as a child (pick)',
    group: 'Notes',
    run: withCursor((s, id) => s.openPalette({ kind: 'link', noteId: id, as: s.direction === 'flow' ? 'after' : 'dependency' })),
  },
  {
    keys: 'A',
    desc: 'Link an existing note as a parent (pick)',
    group: 'Notes',
    run: withCursor((s, id) => s.openPalette({ kind: 'link', noteId: id, as: s.direction === 'flow' ? 'dependency' : 'after' })),
  },

  { keys: '/', desc: 'Search notes', group: 'View', run: (s) => s.openPalette({ kind: 'jump' }) },
  { keys: '.', desc: 'Show / hide completed', group: 'View', run: (s) => s.toggleShowCompleted() },
  { keys: 'r', desc: 'Flip direction (flow ⇄ goal)', group: 'View', treeOnly: true, run: (s) => s.setDirection(s.direction === 'flow' ? 'goal' : 'flow') },
  {
    keys: 'I',
    desc: 'Isolate the cursor’s tree / show all',
    group: 'View',
    treeOnly: true,
    run: (s) => s.setIsolate(s.isolateId ? null : s.selectedId),
  },
  { keys: '+', desc: 'Zoom in ([count]+: more)', group: 'View', treeOnly: true, run: (s, count) => s.zoom(count ?? 1) },
  { keys: '-', desc: 'Zoom out ([count]-: more)', group: 'View', treeOnly: true, run: (s, count) => s.zoom(-(count ?? 1)) },
  { keys: '=', desc: 'Reset layout (undo card dragging)', group: 'View', treeOnly: true, run: (s) => s.resetLayout() },
  { keys: '?', desc: 'This help', group: 'View', run: (s) => s.toggleHelp() },
  { keys: 'Escape', desc: 'Close the editor panel / help', group: 'View', run: (s) => (s.helpOpen ? s.toggleHelp() : s.closePanel()) },

  { keys: 'u', desc: 'Undo', group: 'History', run: (s) => void s.undo() },
  { keys: '<C-r>', desc: 'Redo', group: 'History', run: (s) => void s.redo() },
  { keys: '<C-z>', desc: 'Undo', group: 'History', run: (s) => void s.undo() },
  { keys: '<C-Z>', desc: 'Redo', group: 'History', run: (s) => void s.redo() },
]

const SEQUENCE_TIMEOUT = 1000

/** Turns a keydown into a token like "j", "G", "<C-r>", or null for bare modifiers. */
function token(e: KeyboardEvent): string | null {
  if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return null
  if (e.ctrlKey || e.metaKey) return `<C-${e.shiftKey ? e.key.toUpperCase() : e.key.toLowerCase()}>`
  return e.key
}

/**
 * Vim-style key handler: counts ("3j"), multi-key sequences ("gg"), and a
 * timeout that drops a half-typed sequence.
 */
export function createKeyHandler() {
  let count = ''
  let pending = ''
  let timer: ReturnType<typeof setTimeout> | undefined

  const reset = () => {
    count = ''
    pending = ''
    clearTimeout(timer)
  }

  return (e: KeyboardEvent): boolean => {
    const t = token(e)
    if (!t) return false
    const s = useStore.getState()

    // Counts: digits before a command (a leading 0 isn't a count).
    if (!pending && /^[0-9]$/.test(t) && (count || t !== '0')) {
      count += t
      clearTimeout(timer)
      timer = setTimeout(reset, SEQUENCE_TIMEOUT)
      return true
    }

    const seq = pending + t
    const usable = BINDINGS.filter((b) => !b.treeOnly || s.tab === 'tree')
    const exact = usable.find((b) => b.keys === seq)
    if (exact) {
      const n = count ? parseInt(count, 10) : undefined
      reset()
      exact.run(s, n)
      return true
    }
    if (usable.some((b) => b.keys.startsWith(seq))) {
      pending = seq
      clearTimeout(timer)
      timer = setTimeout(reset, SEQUENCE_TIMEOUT)
      return true
    }
    reset()
    return false
  }
}
