import type { Motion } from '../core'
import { useStore, type State, type Tab } from '../store/store'
import { getTagRows } from '../store/view'

export interface Binding {
  /** Key sequence, e.g. "j", "gg", "<C-r>". */
  keys: string
  desc: string
  group: 'Move' | 'Notes' | 'View' | 'Search' | 'Tags' | 'Graph' | 'History'
  /** Tabs where the key works (default: all). The first binding that fits wins. */
  tabs?: Tab[]
  /** Works even while typing in a field (a single Ctrl key, like the palette's). */
  global?: boolean
  run(s: State, count: number | undefined): void
}

/** Tabs that show the tree view. */
const TREE: Tab[] = ['tree', 'search']
export const TAB_ORDER: Tab[] = ['tree', 'search', 'tags', 'graph']
/** Tabs where the cursor is a note. */
const NOTES: Tab[] = [...TREE, 'graph']
/** Tree keys that also work in the graph. */
const TREE_GRAPH: Tab[] = NOTES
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

  // Graph view.
  { keys: 'e', desc: 'Lines: dependencies and [[links]] → dependencies only → [[links]] only', group: 'Graph', tabs: ['graph'], run: (s) => s.setGraphEdges() },
  { keys: 't', desc: 'Open the note in the Tree tab', group: 'Graph', tabs: ['graph'], run: withCursor((s, id) => (s.setTab('tree'), s.jumpTo(id))) },

  // Search view.
  { keys: 't', desc: 'Open the note in the full Tree tab', group: 'Search', tabs: ['search'], run: withCursor((s, id) => (s.setTab('tree'), s.jumpTo(id))) },
  { keys: '/', desc: 'Edit the search', group: 'Search', tabs: ['search'], run: (s) => s.focusSearch() },

  { keys: 'h', desc: 'One column left (the note you came from, else a parent)', group: 'Move', tabs: TREE_GRAPH, run: motion('left') },
  { keys: 'l', desc: 'One column right (a child if one is there)', group: 'Move', tabs: TREE_GRAPH, run: motion('right') },
  { keys: 'j', desc: 'Down the column (across trees) / tag list', group: 'Move', run: motion('down') },
  { keys: 'k', desc: 'Up the column (across trees) / tag list', group: 'Move', run: motion('up') },
  { keys: 'H', desc: 'Leftmost column of this tree', group: 'Move', tabs: TREE, run: motion('treeStart') },
  { keys: 'L', desc: 'Rightmost column of this tree', group: 'Move', tabs: TREE, run: motion('treeEnd') },
  { keys: 'J', desc: 'Next note with the same parent', group: 'Move', tabs: TREE, run: motion('siblingDown') },
  { keys: 'K', desc: 'Previous note with the same parent', group: 'Move', tabs: TREE, run: motion('siblingUp') },
  { keys: 'gg', desc: 'Top of the column / tag list ([count]gg: count-th)', group: 'Move', run: motion('first') },
  { keys: 'G', desc: 'Bottom of the column / tag list ([count]G: count-th)', group: 'Move', run: motion('last') },
  {
    keys: '}',
    desc: 'Next card linked to this one, clockwise: right side top to bottom, then left side bottom to top, then back to this card',
    group: 'Move',
    tabs: TREE,
    run: (s, count) => s.cycleLinks(count ?? 1),
  },
  { keys: '{', desc: 'Previous card linked to this one (counter-clockwise, from the top left, then back to this card)', group: 'Move', tabs: TREE, run: (s, count) => s.cycleLinks(-(count ?? 1)) },
  { keys: 'gj', desc: 'Next tree', group: 'Move', tabs: TREE, run: motion('nextTree') },
  { keys: 'gk', desc: 'Previous tree', group: 'Move', tabs: TREE, run: motion('prevTree') },
  {
    keys: ']',
    desc: 'Leaves clockwise around this tree: starts at the leaf above (else above and to the right), then right along the top, down the right side, left along the bottom ([ steps back)',
    group: 'Move',
    tabs: TREE,
    run: (s, count) => s.cycleLeaves(1, count ?? 1),
  },
  {
    keys: '[',
    desc: 'Leaves from below: starts at the leaf below (else below and to the left), then left along the bottom, up, right along the top (] steps back)',
    group: 'Move',
    tabs: TREE,
    run: (s, count) => s.cycleLeaves(-1, count ?? 1),
  },
  { keys: 'n', desc: 'Next match of the last search (filter or Ctrl+K), wrapping', group: 'Move', tabs: TREE, run: (s, count) => s.searchNext(1, count) },
  { keys: 'N', desc: 'Previous match of the last search', group: 'Move', tabs: TREE, run: (s, count) => s.searchNext(-1, count) },
  { keys: 'zz', desc: 'Center on the cursor', group: 'Move', tabs: TREE_GRAPH, run: (s) => s.centerCursor() },

  { keys: 'Enter', desc: 'Edit the note (focus its title)', group: 'Notes', tabs: NOTES, run: withCursor((s) => s.openPanel(true)) },
  { keys: 'i', desc: 'Edit the note', group: 'Notes', tabs: NOTES, run: withCursor((s) => s.openPanel(true)) },
  { keys: 'x', desc: 'Toggle done', group: 'Notes', tabs: NOTES, run: withCursor((s, id) => s.toggleDone(id)) },
  { keys: 'X', desc: 'Delete the note (asks first)', group: 'Notes', tabs: NOTES, run: withCursor((s, id) => s.requestDelete(id)) },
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
  { keys: 'gn', desc: 'New unlinked note', group: 'Notes', run: (s) => void s.newNote() },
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
  {
    keys: 'gd',
    desc: 'Go to a note linked with [[…]] (ones this note links to, and ones linking to it)',
    group: 'Notes',
    tabs: NOTES,
    run: withCursor((s, id) => s.openPalette({ kind: 'wikilinks', noteId: id })),
  },

  { keys: '/', desc: 'Filter the tree (Enter: back to the notes; n / N step through the matches)', group: 'View', tabs: ['tree', 'graph'], run: (s) => s.focusFilter() },
  { keys: '<C-k>', desc: 'Search notes, even while typing (Ctrl+J/K move in the list)', group: 'View', global: true, run: (s) => s.openPalette({ kind: 'jump' }) },
  { keys: '.', desc: 'Show / hide completed', group: 'View', run: (s) => s.toggleShowCompleted() },
  { keys: ' ', desc: 'Hide the cursor’s note for now (its spot stays; . doesn’t bring it back)', group: 'View', tabs: TREE, run: (s) => s.tempHide() },
  { keys: '(', desc: 'Bring back the last note hidden with Space (again: the one before)', group: 'View', tabs: TREE, run: (s) => s.tempUnhide() },
  { keys: ')', desc: 'Hide again the last note brought back with (', group: 'View', tabs: TREE, run: (s) => s.tempRehide() },
  { keys: 'r', desc: 'Flip direction (flow ⇄ goal)', group: 'View', tabs: TREE_GRAPH, run: (s) => s.setDirection(s.direction === 'flow' ? 'goal' : 'flow') },
  {
    keys: 'I',
    desc: 'Isolate the cursor’s tree / show all',
    group: 'View',
    tabs: TREE_GRAPH,
    run: (s) => s.setIsolate(s.isolateId ? null : s.selectedId),
  },
  {
    keys: 'f',
    desc: 'Focus as root: only the cursor’s note and what it depends on (again on the focused note: show all)',
    group: 'View',
    tabs: TREE_GRAPH,
    run: (s) => s.setFocus(!s.selectedId || (s.focusId === s.selectedId && !s.focusOthers) ? null : s.selectedId),
  },
  {
    keys: 'gf',
    desc: 'Focus as root in the cursor’s tree only; other trees and marked notes stay (again on the focused note: show all)',
    group: 'View',
    tabs: TREE,
    run: (s) => s.setFocus(!s.selectedId || (s.focusId === s.selectedId && s.focusOthers) ? null : s.selectedId, true),
  },
  { keys: '+', desc: 'Zoom in ([count]+: more)', group: 'View', tabs: TREE_GRAPH, run: (s, count) => s.zoom(count ?? 1) },
  { keys: '-', desc: 'Zoom out ([count]-: more)', group: 'View', tabs: TREE_GRAPH, run: (s, count) => s.zoom(-(count ?? 1)) },
  { keys: 'F', desc: 'Fit everything on screen', group: 'View', tabs: TREE_GRAPH, run: (s) => s.fitView() },
  { keys: 'zs', desc: 'Ring the other trees around the cursor’s tree / back to the stack', group: 'View', tabs: TREE, run: (s) => s.toggleSurround() },
  { keys: 'zf', desc: 'Fit the cursor’s tree on screen', group: 'View', tabs: TREE, run: (s) => s.fitView(true) },
  { keys: '=', desc: 'Reset layout (undo card dragging)', group: 'View', tabs: TREE, run: (s) => s.resetLayout() },
  { keys: 'gt', desc: 'Next tab (tree → search → tags → graph)', group: 'View', run: (s) => s.setTab(TAB_ORDER[(TAB_ORDER.indexOf(s.tab) + 1) % TAB_ORDER.length]) },
  {
    keys: 'gT',
    desc: 'Previous tab',
    group: 'View',
    run: (s) => s.setTab(TAB_ORDER[(TAB_ORDER.indexOf(s.tab) + TAB_ORDER.length - 1) % TAB_ORDER.length]),
  },
  { keys: 'g1', desc: 'Tree tab', group: 'View', run: (s) => s.setTab('tree') },
  { keys: 'g2', desc: 'Search tab', group: 'View', run: (s) => s.setTab('search') },
  { keys: 'g3', desc: 'Tags tab', group: 'View', run: (s) => s.setTab('tags') },
  { keys: 'g4', desc: 'Graph tab', group: 'View', run: (s) => s.setTab('graph') },
  { keys: '?', desc: 'This help', group: 'View', run: (s) => s.toggleHelp() },
  { keys: ',', desc: 'Settings: change any key', group: 'View', run: (s) => s.toggleSettings() },
  {
    keys: 'Escape',
    desc: 'Stop cycling links ({ / }) / close the editor panel / help',
    group: 'View',
    run: (s) => (s.helpOpen ? s.toggleHelp() : s.endLinkCycle() || s.closePanel()),
  },

  { keys: 'u', desc: 'Undo', group: 'History', run: (s) => void s.undo() },
  { keys: '<C-r>', desc: 'Redo', group: 'History', run: (s) => void s.redo() },
  { keys: '<C-z>', desc: 'Undo', group: 'History', run: (s) => void s.undo() },
  { keys: '<C-Z>', desc: 'Redo', group: 'History', run: (s) => void s.redo() },
]

/** Stable id for a binding, from its default keys and tabs, used to store rebinds. */
export const bindingId = (b: Binding) => `${tabsKey(b.tabs)}:${b.keys}`

/** Tabs as stored in rebind ids. The graph tab came later: keys it shares with the tree keep their old ids. */
const tabsKey = (tabs?: Tab[]) => {
  if (!tabs) return 'all'
  const older = tabs.filter((t) => t !== 'graph')
  return (older.length ? older : tabs).join('+')
}

export interface ActiveBinding extends Binding {
  id: string
  defaultKeys: string
}

let lastOverrides: Record<string, string> | undefined
let lastActive: ActiveBinding[] = []
/** Every binding with the user's rebinds applied (unbound ones keep keys ''). */
export function allBindings(overrides: Record<string, string>): ActiveBinding[] {
  if (overrides === lastOverrides) return lastActive
  lastOverrides = overrides
  lastActive = BINDINGS.map((b) => {
    const id = bindingId(b)
    return { ...b, id, defaultKeys: b.keys, keys: overrides[id] ?? b.keys }
  })
  return lastActive
}

/** Bindings that currently have a key, in table order (the first that fits wins). */
export const activeBindings = (overrides: Record<string, string>) => allBindings(overrides).filter((b) => b.keys)

/** The current keys for a default binding, for hints in the UI ('' if unbound). */
export const keysFor = (overrides: Record<string, string>, defaultKeys: string, tabs?: Tab[]) =>
  overrides[`${tabsKey(tabs)}:${defaultKeys}`] ?? defaultKeys

const KEY_TOKEN = /<[^>]+>|Arrow\w+|Enter|Escape|Tab|Backspace|Delete|Home|End|PageUp|PageDown|F\d+|./gs

/** "<C-r>" → "Ctrl+r", "<C-Z>" → "Ctrl+Shift+Z", " " → "Space", "gEnter" → "g Enter". */
export function prettyKeys(keys: string) {
  const parts = (keys.match(KEY_TOKEN) ?? []).map((t) =>
    t === ' ' ? 'Space' : t.replace(/^<C-([A-Z])>$/, 'Ctrl+Shift+$1').replace(/^<C-(.+)>$/, 'Ctrl+$1'),
  )
  return parts.join(parts.some((p) => p.length > 1) ? ' ' : '')
}

const overlaps = (a: Binding, b: Binding) => (a.tabs ?? TAB_ORDER).some((t) => (b.tabs ?? TAB_ORDER).includes(t))

/**
 * Problems with a binding's keys: another binding in a shared tab with the same
 * keys, or one whose keys start with these (so one of them can never fire).
 * Clashes between two untouched defaults are by design and not reported.
 */
export function keyProblems(b: ActiveBinding, all: ActiveBinding[]): string[] {
  if (!b.keys) return []
  const out: string[] = []
  if (/^[1-9]/.test(b.keys)) out.push('Starts with a digit, which types a count instead')
  for (const o of all) {
    if (o === b || !o.keys || !overlaps(o, b)) continue
    if (o.keys === o.defaultKeys && b.keys === b.defaultKeys) continue
    if (o.keys === b.keys) out.push(`Same keys as “${o.desc}”`)
    else if (o.keys.startsWith(b.keys)) out.push(`Blocks “${o.desc}” (${prettyKeys(o.keys)})`)
    else if (b.keys.startsWith(o.keys)) out.push(`Blocked by “${o.desc}” (${prettyKeys(o.keys)})`)
  }
  return out
}

export const SEQUENCE_TIMEOUT = 1000

/** Turns a keydown into a token like "j", "G", "<C-r>", or null for bare modifiers. */
export function token(e: KeyboardEvent): string | null {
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
    const usable = activeBindings(s.keyOverrides).filter((b) => !b.tabs || b.tabs.includes(s.tab))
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
