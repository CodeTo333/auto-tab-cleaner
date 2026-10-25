export type NoteId = string
export type TagId = string

export type NoteStatus = 'open' | 'done'

/** How a done note was completed: normally, or despite open dependencies. */
export type Completion = 'normal' | 'exception'

export interface DependencyRef {
  noteId: NoteId
  /** Only applies when the dependency was reached through this group of its own (OR-dependency variants). */
  viaGroup?: string
}

/** All deps in a group must be done. A note unlocks when ANY of its groups is satisfied. */
export interface DependencyGroup {
  id: string
  label?: string
  deps: DependencyRef[]
}

export interface Note {
  id: NoteId
  title: string
  todo: string
  body: string
  /** Own tags only; inherited tags are derived (see inherit.ts). */
  tags: TagId[]
  status: NoteStatus
  completion?: Completion
  completedAt?: number
  createdAt: number
  updatedAt: number
  dependencyGroups: DependencyGroup[]
}

export interface Tag {
  id: TagId
  name: string
  parentIds: TagId[]
}

export type ViewType = 'blank' | 'tree' | 'graph'
export type Direction = 'flow' | 'goal'

/** A saved working context: the view "registers" plus an ordered stack of notes. */
export interface Context {
  id: string
  name: string
  query: string
  viewType: ViewType
  direction: Direction
  cursor?: NoteId
  focusRoot?: NoteId
  stack: NoteId[]
  lastVisited?: number
}

export type Availability = 'done' | 'available' | 'blocked'
