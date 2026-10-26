import { compileQuery, computeLayout, filterTagRows, tagRows, treeContaining, type Layout, type NoteId, type TagRow } from '../core'
import type { State } from './store'

export interface View {
  visible: Set<NoteId>
  layout: Layout
}

/** The query the current tab filters by. */
export const activeQuery = (s: State) => (s.tab === 'search' ? s.searchQuery : s.query)

let cache: { inputs: unknown[]; view: View } | null = null

/**
 * The visible notes and their layout, shared by the tree view and the vim
 * keymap. Memoized on the inputs, so it's safe to call from selectors.
 */
export function getView(s: State): View {
  const query = activeQuery(s)
  const marksOn = s.markedOnly ? s.marks : null
  const inputs = [s.graph, s.tagIndex, s.effectiveTags, query, s.tab === 'search', s.showCompleted, s.isolateId, s.direction, marksOn]
  if (cache && cache.inputs.every((v, i) => v === inputs[i])) return cache.view

  const match = compileQuery(query, { graph: s.graph, tags: s.tagIndex, effectiveTags: s.effectiveTags })
  // The search tab shows nothing until there's something to search for.
  let ids = s.tab === 'search' && !query.trim() ? [] : [...s.graph.notes.keys()].filter(match)
  // Isolate before hiding completed notes, so a hidden done root doesn't split the tree.
  if (s.isolateId) {
    const tree = treeContaining(s.graph, new Set(ids), s.isolateId)
    if (tree) ids = ids.filter((id) => tree.has(id))
  }
  if (marksOn) ids = ids.filter((id) => marksOn[id])
  if (!s.showCompleted) ids = ids.filter((id) => s.graph.notes.get(id)!.status !== 'done')

  const visible = new Set(ids)
  const view = { visible, layout: computeLayout(s.graph, visible, s.direction) }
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
