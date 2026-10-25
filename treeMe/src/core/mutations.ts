import { getNote, type Graph } from './graph'
import type { DependencyGroup, Note, NoteId } from './types'

export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

export function createNote(fields: Partial<Note>, now: number): Note {
  return {
    id: newId(),
    title: '',
    todo: '',
    body: '',
    tags: [],
    status: 'open',
    dependencyGroups: [],
    ...fields,
    createdAt: now,
    updatedAt: now,
  }
}

export function updateNote(note: Note, patch: Partial<Note>, now: number): Note {
  return { ...note, ...patch, id: note.id, updatedAt: now }
}

/**
 * Makes `noteId` depend on `depId`, in `groupId` or the first group (created if
 * there are none). Loop checks happen before this; see wouldCreateCycle.
 */
export function addDependency(graph: Graph, noteId: NoteId, depId: NoteId, now: number, groupId?: string): Note[] {
  const note = getNote(graph, noteId)
  getNote(graph, depId)
  const groups: DependencyGroup[] = note.dependencyGroups.length
    ? note.dependencyGroups
    : [{ id: 'main', deps: [] }]
  const target = groups.find((g) => g.id === groupId) ?? groups[0]
  if (target.deps.some((d) => d.noteId === depId)) return []
  const dependencyGroups = groups.map((g) => (g === target ? { ...g, deps: [...g.deps, { noteId: depId }] } : g))
  return [updateNote(note, { dependencyGroups }, now)]
}

/**
 * Removes `depId` from `groupId`, or from every group. Empty groups are dropped
 * since an empty group would count as satisfied and unblock the note.
 */
export function removeDependency(graph: Graph, noteId: NoteId, depId: NoteId, now: number, groupId?: string): Note[] {
  const note = getNote(graph, noteId)
  let changed = false
  const dependencyGroups = note.dependencyGroups
    .map((g) => {
      if (groupId && g.id !== groupId) return g
      const deps = g.deps.filter((d) => d.noteId !== depId)
      if (deps.length !== g.deps.length) changed = true
      return { ...g, deps }
    })
    .filter((g) => g.deps.length > 0)
  return changed ? [updateNote(note, { dependencyGroups }, now)] : []
}

/** Notes that referenced `id`, with those references removed. */
export function detachNote(graph: Graph, id: NoteId, now: number): Note[] {
  return [...graph.dependents.get(id)!].flatMap((d) => removeDependency(graph, d, id, now))
}
