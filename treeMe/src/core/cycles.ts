import type { Graph } from './graph'
import { stronglyConnectedComponents } from './scc'
import type { NoteId } from './types'

/**
 * If making `noteId` depend on `depId` would close a loop, returns the loop as
 * a path starting and ending at `noteId`, read as "depends on" arrows:
 * [noteId, depId, ..., noteId]. Returns null if no loop would form.
 * Loops are allowed; this only feeds the warning.
 */
export function wouldCreateCycle(graph: Graph, noteId: NoteId, depId: NoteId): NoteId[] | null {
  if (noteId === depId) return [noteId, noteId]

  // A loop forms iff depId already (transitively) depends on noteId.
  const parent = new Map<NoteId, NoteId>()
  const queue: NoteId[] = [depId]
  const seen = new Set<NoteId>([depId])
  while (queue.length) {
    const id = queue.shift()!
    if (id === noteId) {
      const path: NoteId[] = []
      for (let cur: NoteId | undefined = id; cur !== undefined; cur = parent.get(cur)) path.push(cur)
      // path is noteId ... depId; reverse it and prepend noteId.
      return [noteId, ...path.reverse()]
    }
    for (const next of graph.deps.get(id) ?? []) {
      if (seen.has(next)) continue
      seen.add(next)
      parent.set(next, id)
      queue.push(next)
    }
  }
  return null
}

/** Every existing loop, as groups of notes (SCCs with more than one note, or a self-dependency). */
export function findCycles(graph: Graph): NoteId[][] {
  return stronglyConnectedComponents(graph.notes.keys(), (id) => graph.deps.get(id)!).filter(
    (c) => c.length > 1 || graph.deps.get(c[0])!.has(c[0]),
  )
}
