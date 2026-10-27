import { compileQuery, computeLayout, dependencySubtree, filterTagRows, softLeaves, surroundLayout, tagRows, withoutGhosts, treeContaining, type Layout, type NoteId, type Surround, type TagRow } from '../core'
import type { State } from './store'

export interface View {
  visible: Set<NoteId>
  layout: Layout
  /** The layout as it was before lingering notes were taken out (same spots for everyone else). */
  full: Layout
}

/** Where each dot in the graph view is (graph coordinates, y down), kept up to date by the view for h/j/k/l. */
export const graphPoints = new Map<NoteId, { x: number; y: number }>()

/** The query the current tab filters by. */
export const activeQuery = (s: State) => (s.tab === 'search' ? s.searchQuery : s.query)

let cache: { inputs: unknown[]; view: View } | null = null

/** Everything about what's shown except the notes themselves; changing any of it ends lingering. */
export const viewKey = (s: State) =>
  JSON.stringify([s.tab, activeQuery(s), s.tagMatch, s.showCompleted, s.isolateId, s.focusId, s.focusOthers, s.direction, s.markedOnly, s.layoutVersion])

/**
 * The visible notes and their layout, shared by the tree view and the vim
 * keymap. Memoized on the inputs, so it's safe to call from selectors.
 */
export function getView(s: State): View {
  const query = activeQuery(s)
  const marksOn = s.markedOnly ? s.marks : null
  const linger = s.lingering.view === viewKey(s) ? s.lingering.ids : null
  const revealed = s.revealed.view === viewKey(s) ? s.revealed.ids : null
  const inputs = [revealed, s.graph, s.tagIndex, s.effectiveTags, s.tagMatch, query, s.tab === 'search', s.showCompleted, s.isolateId, s.focusId, s.focusOthers, s.focusOthers ? s.marks : null, s.focusKeep, s.direction, marksOn, linger, s.tempHidden, s.layoutVersion]
  if (cache && cache.inputs.every((v, i) => v === inputs[i])) return cache.view

  const match = compileQuery(query, { graph: s.graph, tags: s.tagIndex, effectiveTags: s.effectiveTags, tagMatch: s.tagMatch })
  // The search tab shows nothing until there's something to search for.
  let ids = s.tab === 'search' && !query.trim() ? [] : [...s.graph.notes.keys()].filter(match)
  // Focus as root: the note and everything it depends on. With gf, only the
  // focused note's own tree is trimmed (marked notes in it stay too); other
  // trees and loose notes stay.
  if (s.focusId && s.graph.notes.has(s.focusId)) {
    const sub = dependencySubtree(s.graph, s.focusId)
    const own = s.focusOthers ? treeContaining(s.graph, new Set(ids), s.focusId) : null
    ids = ids.filter((id) => sub.has(id) || (own !== null && (!own.has(id) || !!s.marks[id] || s.focusKeep.has(id))))
  }
  // Isolate before hiding completed notes, so a hidden done root doesn't split the tree.
  if (s.isolateId) {
    const tree = treeContaining(s.graph, new Set(ids), s.isolateId)
    if (tree) ids = ids.filter((id) => tree.has(id))
  }
  if (marksOn) ids = ids.filter((id) => marksOn[id])
  // Notes completed just now, and notes hidden for now with Space, are hidden,
  // but the layout keeps their spots so nothing moves.
  const ghosts = new Set<NoteId>()
  const temp = new Set(s.tempHidden)
  ids = ids.filter((id) => {
    if (!s.showCompleted && s.graph.notes.get(id)!.status === 'done') {
      if (linger?.has(id)) ghosts.add(id)
      return false
    }
    if (temp.has(id)) {
      ghosts.add(id)
      return false
    }
    return true
  })

  // Notes jumped to that the view would hide show anyway.
  for (const id of revealed ?? []) if (s.graph.notes.has(id) && !ids.includes(id)) ids.push(id)
  ghosts.forEach((id) => revealed?.has(id) && ghosts.delete(id))
  const visible = new Set(ids)
  const full = computeLayout(s.graph, new Set([...ids, ...ghosts]), s.direction, s.layoutVersion)
  const view = { visible, layout: withoutGhosts(full, ghosts), full }
  cache = { inputs, view }
  return view
}

const memo = <T,>(inputsOf: (s: State) => unknown[], compute: (s: State) => T) => {
  let last: { inputs: unknown[]; value: T } | null = null
  return (s: State): T => {
    const inputs = inputsOf(s)
    if (last && last.inputs.every((v, i) => v === inputs[i])) return last.value
    last = { inputs, value: compute(s) }
    return last.value
  }
}

/** The tag browser's rows. */
export const getTagRows = memo((s) => [s.tagIndex, s.tagFilter], (s): TagRow[] => filterTagRows(tagRows(s.tagIndex), s.tagFilter))

/** Cards that count as leaves although their dashed links go on, through completed notes only. */
export const getSoftLeaves = memo(
  (s) => [getView(s), s.graph, s.direction],
  (s): Set<NoteId> => {
    const { layout, visible } = getView(s)
    return softLeaves(s.graph, layout, visible, s.direction)
  },
)

/** zs: where the trees move to ring the surrounded one, or null when it's off. */
export const getSurround = memo(
  (s) => [getView(s).full, s.surroundId, s.surroundPrev],
  (s): Surround | null => (s.surroundId ? surroundLayout(getView(s).full, s.surroundId, s.surroundPrev ?? undefined) : null),
)
