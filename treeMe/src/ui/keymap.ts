import type { Motion } from '../core'
import { useStore, type State, type Tab } from '../store/store'
import { getTagRows } from '../store/view'

export interface Binding {
  /** Key sequence, e.g. "j", "gg", "<C-r>". */
  keys: string
  desc: string
  group: 'Move' | 'Notes' | 'View' | 'Search' | 'Tags' | 'History'
  /** Tabs where the key works (default: all). The first binding that fits wins. */
  tabs?: Tab[]
  run(s: State, count: number | undefined): void
}

/** Tabs that show the tree view. */
const TREE: Tab[] = ['tree', 'search']
const TAB_ORDER: Tab[] = ['tree', 'search', 'tags']
/** Tabs where the cursor is a note. */
const NOTES: Tab[] = TREE
const tagUnderCursor = (s: State) => getTagRows(s).find((r) => r.key === s.tagCursor)?.tag

const motion = (m: Motion) => (s: State, count: number | undefined) => s.nav(m, count)
const withTag = (s: State, fn: (id: string) => void) => {
  const tag = tagUnderCursor(s)
  if (tag) fn(tag.id)
  else s.nav('down')
}
const withCursor = (fn: (s: State, id: string) => void) => (s: State) => {
  if (s.selectedId) fn(s, s.selectedId)
  else s.nav('down') // first press just places the cursor
}

export const BINDINGS: Binding[] = [
  // Tag browser (listed first so they win over the note keys below).
  { keys: 'Enter', desc: 'Search notes with this tag', group: 'Tags', tabs: ['tags'], run: (s) => withTag(s, (id) => s.showTag(id, 'search')) },
  { keys: 't', desc: 'Show this tag’s notes in the tree', group: 'Tags', tabs: ['tags'], run: (s) => withTag(s, (id) => s.showTag(id, 'tree')) },
  { keys: 'c', desc: 'Rename the tag', group: 'Tags', tabs: ['tags'], run: (s) => withTag(s, () => s.requestTagAction('rename')) },
  { keys: 'm', desc: 'Nest the tag under another', group: 'Tags', tabs: ['tags'], run: (s) => withTag(s, () => s.requestTagAction('parent')) },
  { keys: '/', desc: 'Search the tags', group: 'Tags', tabs: ['tags'], run: (s) => s.focusTagFilter() },
  { keys: 'n', desc: 'New tag (under the cursor’s tag)', group: 'Tags', tabs: ['tags'], run: (s) => s.requestTagAction('new') },
  {
    keys: 'dd',
    desc: 'Delete the tag (notes lose it)',
    group: 'Tags',
    tabs: ['tags'],
    run: (s) => withTag(s, (id) => void s.deleteTag(id)),
  },

  // Search view.
  { keys: 't', desc: 'Open the note in the full Tree tab', group: 'Search', tabs: ['search'], run: withCursor((s, id) => (s.setTab('tree'), s.jumpTo(id))) },
  { keys: '/', desc: 'Edit the search', group: 'Search', tabs: ['search'], run: (s) => s.focusSearch() },

  { keys: 'h', desc: 'One column left (the note you came from, else a parent)', group: 'Move', tabs: TREE, run: motion('left') },
  { keys: 'l', desc: 'One column right (a child if one is there)', group: 'Move', tabs: TREE, run: motion('right') },
  { keys: 'j', desc: 'Down the column (across trees) / tag list', group: 'Move', run: motion('down') },
  { keys: 'k', desc: 'Up the column (across trees) / tag list', group: 'Move', run: motion('up') },
  { keys: 'J', desc: 'Next note with the same parent', group: 'Move', tabs: TREE, run: motion('siblingDown') },
  { keys: 'K', desc: 'Previous note with the same parent', group: 'Move', tabs: TREE, run: motion('siblingUp') },
  { keys: 'gg', desc: 'Top of the column / tag list ([count]gg: count-th)', group: 'Move', run: motion('first') },
  { keys: 'G', desc: 'Bottom of the column / tag list ([count]G: count-th)', group: 'Move', run: motion('last') },
  { keys: '}', desc: 'Next tree', group: 'Move', tabs: TREE, run: motion('nextTree') },
  { keys: '{', desc: 'Previous tree', group: 'Move', tabs: TREE, run: motion('prevTree') },
  { keys: ']', desc: 'Next leaf (end note) in this tree, wrapping', group: 'Move', tabs: TREE, run: motion('nextLeaf') },
  { keys: '[', desc: 'Previous leaf in this tree, wrapping', group: 'Move', tabs: TREE, run: motion('prevLeaf') },
  { keys: 'zz', desc: 'Center on the cursor', group: 'Move', tabs: TREE, run: (s) => s.centerCursor() },

  { keys: 'Enter', desc: 'Edit the note (focus its title)', group: 'Notes', tabs: NOTES, run: withCursor((s) => s.openPanel(true)) },
  { keys: 'i', desc: 'Edit the note', group: 'Notes', tabs: NOTES, run: withCursor((s) => s.openPanel(true)) },
  { keys: 'x', desc: 'Toggle done', group: 'Notes', tabs: NOTES, run: withCursor((s, id) => s.toggleDone(id)) },
  {
    keys: 'o',
    desc: 'New note to the right (child in this direction)',
    group: 'Notes',
    tabs: TREE,
    run: withCursor((s, id) => void s.newLinkedNote(id, s.direction === 'flow' ? 'after' : 'dependency')),
  },
  {
    keys: 'O',
    desc: 'New note to the left (parent in this direction)',
    group: 'Notes',
    tabs: TREE,
    run: withCursor((s, id) => void s.newLinkedNote(id, s.direction === 'flow' ? 'dependency' : 'after')),
  },
  { keys: 'm', desc: 'Mark / unmark the note (Shift+click works too)', group: 'Notes', tabs: TREE, run: withCursor((s, id) => s.toggleMark(id)) },
  { keys: 'M', desc: 'Show only marked notes / show all', group: 'Notes', tabs: TREE, run: (s) => s.toggleMarkedOnly() },
  { keys: 'cm', desc: 'Clear all marks', group: 'Notes', tabs: TREE, run: (s) => s.clearMarks() },
  { keys: 'n', desc: 'New unlinked note', group: 'Notes', run: (s) => void s.newNote() },
  {
    keys: 'a',
    desc: 'Link an existing note as a child (pick)',
    group: 'Notes',
    tabs: NOTES,
    run: withCursor((s, id) => s.openPalette({ kind: 'link', noteId: id, as: s.direction === 'flow' ? 'after' : 'dependency' })),
  },
  {
    keys: 'A',
    desc: 'Link an existing note as a parent (pick)',
    group: 'Notes',
    tabs: NOTES,
    run: withCursor((s, id) => s.openPalette({ kind: 'link', noteId: id, as: s.direction === 'flow' ? 'dependency' : 'after' })),
  },

  { keys: '/', desc: 'Search notes', group: 'View', run: (s) => s.openPalette({ kind: 'jump' }) },
  { keys: '.', desc: 'Show / hide completed', group: 'View', run: (s) => s.toggleShowCompleted() },
  { keys: 'r', desc: 'Flip direction (flow ⇄ goal)', group: 'View', tabs: TREE, run: (s) => s.setDirection(s.direction === 'flow' ? 'goal' : 'flow') },
  {
    keys: 'I',
    desc: 'Isolate the cursor’s tree / show all',
    group: 'View',
    tabs: TREE,
    run: (s) => s.setIsolate(s.isolateId ? null : s.selectedId),
  },
  { keys: '+', desc: 'Zoom in ([count]+: more)', group: 'View', tabs: TREE, run: (s, count) => s.zoom(count ?? 1) },
  { keys: '-', desc: 'Zoom out ([count]-: more)', group: 'View', tabs: TREE, run: (s, count) => s.zoom(-(count ?? 1)) },
  { keys: 'F', desc: 'Fit everything on screen', group: 'View', tabs: TREE, run: (s) => s.fitView() },
  { keys: '=', desc: 'Reset layout (undo card dragging)', group: 'View', tabs: TREE, run: (s) => s.resetLayout() },
  { keys: 'gt', desc: 'Next tab (tree → search → tags)', group: 'View', run: (s) => s.setTab(TAB_ORDER[(TAB_ORDER.indexOf(s.tab) + 1) % 3]) },
  { keys: 'gT', desc: 'Previous tab', group: 'View', run: (s) => s.setTab(TAB_ORDER[(TAB_ORDER.indexOf(s.tab) + 2) % 3]) },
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
    const usable = BINDINGS.filter((b) => !b.tabs || b.tabs.includes(s.tab))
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
