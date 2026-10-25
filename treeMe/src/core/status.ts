import { getNote, type Graph } from './graph'
import type { Availability, DependencyGroup, Note, NoteId } from './types'

export function isDone(note: Note): boolean {
  return note.status === 'done'
}

function groupSatisfied(graph: Graph, group: DependencyGroup): boolean {
  return group.deps.every(({ noteId }) => {
    const dep = graph.notes.get(noteId)
    // A dangling reference can't block anything.
    return !dep || isDone(dep)
  })
}

/** The first dependency group whose deps are all done, or null. */
export function satisfiedGroup(graph: Graph, id: NoteId): DependencyGroup | null {
  return getNote(graph, id).dependencyGroups.find((g) => groupSatisfied(graph, g)) ?? null
}

export function availability(graph: Graph, id: NoteId): Availability {
  const note = getNote(graph, id)
  if (isDone(note)) return 'done'
  if (note.dependencyGroups.length === 0) return 'available'
  return satisfiedGroup(graph, id) ? 'available' : 'blocked'
}

/**
 * Open notes that would have to be done for `id` to be done normally.
 * Follows each note's satisfied group if it has one, else `groupId` (for the
 * starting note) or the first group.
 */
export function openUpstream(graph: Graph, id: NoteId, groupId?: string): NoteId[] {
  const result: NoteId[] = []
  const seen = new Set<NoteId>([id])

  const pickGroup = (noteId: NoteId, preferred?: string): DependencyGroup | undefined => {
    const note = getNote(graph, noteId)
    return (
      satisfiedGroup(graph, noteId) ??
      note.dependencyGroups.find((g) => g.id === preferred) ??
      note.dependencyGroups[0]
    )
  }

  const stack: { id: NoteId; preferred?: string }[] = [{ id, preferred: groupId }]
  while (stack.length) {
    const current = stack.pop()!
    const group = pickGroup(current.id, current.preferred)
    for (const { noteId } of group?.deps ?? []) {
      if (seen.has(noteId) || !graph.notes.has(noteId)) continue
      seen.add(noteId)
      if (isDone(getNote(graph, noteId))) continue
      result.push(noteId)
      stack.push({ id: noteId })
    }
  }
  return result
}

export type CompleteMode =
  /** Only allowed when the note is available. */
  | 'normal'
  /** Done despite open dependencies (e.g. gifted the money instead of saving it). */
  | 'exception'
  /** Also mark every open upstream note done. */
  | 'cascade'

/**
 * Returns the updated notes for completing `id`; the caller persists them.
 * Throws if `mode` is 'normal' and the note is blocked.
 */
export function completeNote(
  graph: Graph,
  id: NoteId,
  mode: CompleteMode,
  now: number,
  groupId?: string,
): Note[] {
  const note = getNote(graph, id)
  if (isDone(note)) return []

  const blocked = availability(graph, id) === 'blocked'
  if (mode === 'normal' && blocked) {
    throw new Error(`"${note.title}" is blocked; complete it as an exception or cascade.`)
  }

  const markDone = (n: Note, completion: Note['completion']): Note => ({
    ...n,
    status: 'done',
    completion,
    completedAt: now,
    updatedAt: now,
  })

  if (mode === 'cascade') {
    const upstream = openUpstream(graph, id, groupId).map((u) => markDone(getNote(graph, u), 'normal'))
    return [...upstream, markDone(note, 'normal')]
  }
  return [markDone(note, mode === 'exception' && blocked ? 'exception' : 'normal')]
}

export function reopenNote(graph: Graph, id: NoteId, now: number): Note[] {
  const note = getNote(graph, id)
  if (!isDone(note)) return []
  const { completion: _c, completedAt: _t, ...rest } = note
  return [{ ...rest, status: 'open', updatedAt: now }]
}
