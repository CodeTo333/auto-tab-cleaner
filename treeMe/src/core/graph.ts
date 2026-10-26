import type { Note, NoteId } from './types'

/**
 * In-memory index over the notes. Only dependencies are stored on notes;
 * dependents ("afters") are derived here.
 */
export interface Graph {
  notes: Map<NoteId, Note>
  /** Union of deps across all of a note's dependency groups. */
  deps: Map<NoteId, Set<NoteId>>
  dependents: Map<NoteId, Set<NoteId>>
}

export function buildGraph(notes: Iterable<Note>): Graph {
  const map = new Map<NoteId, Note>()
  for (const n of notes) map.set(n.id, n)

  const deps = new Map<NoteId, Set<NoteId>>()
  const dependents = new Map<NoteId, Set<NoteId>>()
  for (const id of map.keys()) {
    deps.set(id, new Set())
    dependents.set(id, new Set())
  }

  for (const n of map.values()) {
    for (const group of n.dependencyGroups) {
      for (const { noteId } of group.deps) {
        // Skip dangling references (e.g. a deleted dependency).
        if (!map.has(noteId)) continue
        deps.get(n.id)!.add(noteId)
        dependents.get(noteId)!.add(n.id)
      }
    }
  }

  return { notes: map, deps, dependents }
}

export function getNote(graph: Graph, id: NoteId): Note {
  const note = graph.notes.get(id)
  if (!note) throw new Error(`Unknown note: ${id}`)
  return note
}

/** Notes with no dependencies: roots in the flow direction. */
export function flowRoots(graph: Graph): NoteId[] {
  return [...graph.notes.keys()].filter((id) => graph.deps.get(id)!.size === 0)
}

/** Notes nothing depends on: roots in the goal/project direction. */
export function goalRoots(graph: Graph): NoteId[] {
  return [...graph.notes.keys()].filter((id) => graph.dependents.get(id)!.size === 0)
}

/** Focus as root: `root` and everything it depends on, all the way down. */
export function dependencySubtree(graph: Graph, root: NoteId): Set<NoteId> {
  const out = reachable(graph.deps, root)
  if (graph.notes.has(root)) out.add(root)
  return out
}

/** Every note reachable from `start` by following `edges`, excluding `start` unless it lies on a loop. */
export function reachable(
  edges: Map<NoteId, Set<NoteId>>,
  start: NoteId,
): Set<NoteId> {
  const seen = new Set<NoteId>()
  const stack = [...(edges.get(start) ?? [])]
  while (stack.length) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    for (const next of edges.get(id) ?? []) stack.push(next)
  }
  return seen
}
