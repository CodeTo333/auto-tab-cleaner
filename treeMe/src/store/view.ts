import { compileQuery, computeLayout, treeContaining, type Layout, type NoteId } from '../core'
import type { State } from './store'

export interface View {
  visible: Set<NoteId>
  layout: Layout
}

let cache: { inputs: unknown[]; view: View } | null = null

/**
 * The visible notes and their layout, shared by the tree view and the vim
 * keymap. Memoized on the inputs, so it's safe to call from selectors.
 */
export function getView(s: State): View {
  const inputs = [s.graph, s.tagIndex, s.effectiveTags, s.query, s.showCompleted, s.isolateId, s.direction]
  if (cache && cache.inputs.every((v, i) => v === inputs[i])) return cache.view

  const match = compileQuery(s.query, { graph: s.graph, tags: s.tagIndex, effectiveTags: s.effectiveTags })
  let ids = [...s.graph.notes.keys()].filter(match)
  // Isolate before hiding completed notes, so a hidden done root doesn't split the tree.
  if (s.isolateId) {
    const tree = treeContaining(s.graph, new Set(ids), s.isolateId)
    if (tree) ids = ids.filter((id) => tree.has(id))
  }
  if (!s.showCompleted) ids = ids.filter((id) => s.graph.notes.get(id)!.status !== 'done')

  const visible = new Set(ids)
  const view = { visible, layout: computeLayout(s.graph, visible, s.direction) }
  cache = { inputs, view }
  return view
}
