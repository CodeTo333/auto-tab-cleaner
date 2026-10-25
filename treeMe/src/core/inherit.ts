import type { Graph } from './graph'
import { stronglyConnectedComponents } from './scc'
import type { NoteId, TagId } from './types'

/**
 * Tags flow toward dependencies: a note's effective tags are its own tags plus
 * the effective tags of every note that depends on it, transitively.
 * Notes on a loop share one set.
 */
export function computeEffectiveTags(graph: Graph): Map<NoteId, Set<TagId>> {
  // Following dependents, Tarjan emits downstream components first, so their
  // sets are ready by the time an upstream component needs them.
  const components = stronglyConnectedComponents(graph.notes.keys(), (id) => graph.dependents.get(id)!)
  const result = new Map<NoteId, Set<TagId>>()

  for (const component of components) {
    const tags = new Set<TagId>()
    const members = new Set(component)
    for (const id of component) {
      for (const t of graph.notes.get(id)!.tags) tags.add(t)
      for (const dependent of graph.dependents.get(id)!) {
        if (members.has(dependent)) continue
        for (const t of result.get(dependent)!) tags.add(t)
      }
    }
    for (const id of component) result.set(id, tags)
  }

  return result
}
