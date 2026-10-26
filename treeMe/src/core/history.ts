import type { Note, NoteId, Tag } from './types'

/** A note's state at one moment; null means it didn't exist. */
export interface Snap {
  id: NoteId
  note: Note | null
}

export interface HistoryEntry {
  label: string
  before: Snap[]
  after: Snap[]
  /** The whole tag list before/after, when the step changed tags. */
  tagsBefore?: Tag[]
  tagsAfter?: Tag[]
  /** Consecutive entries with the same key inside COALESCE_MS merge (e.g. typing). */
  key?: string
  at: number
}

export interface History {
  past: HistoryEntry[]
  future: HistoryEntry[]
}

export const emptyHistory = (): History => ({ past: [], future: [] })

const LIMIT = 200
const COALESCE_MS = 2000

/** Adds an entry, merging it into the previous one when their keys match and they're close in time. */
export function record(history: History, entry: HistoryEntry): History {
  const last = history.past[history.past.length - 1]
  if (entry.key && last?.key === entry.key && entry.at - last.at < COALESCE_MS) {
    // Keep the oldest "before", take the newest "after".
    const known = new Set(last.before.map((s) => s.id))
    const merged: HistoryEntry = {
      ...last,
      label: entry.label,
      at: entry.at,
      before: [...last.before, ...entry.before.filter((s) => !known.has(s.id))],
      after: mergeSnaps(last.after, entry.after),
      tagsBefore: last.tagsBefore ?? entry.tagsBefore,
      tagsAfter: entry.tagsAfter ?? last.tagsAfter,
    }
    return { past: [...history.past.slice(0, -1), merged], future: [] }
  }
  return { past: [...history.past, entry].slice(-LIMIT), future: [] }
}

function mergeSnaps(a: Snap[], b: Snap[]): Snap[] {
  const byId = new Map(a.map((s) => [s.id, s]))
  for (const s of b) byId.set(s.id, s)
  return [...byId.values()]
}

/** Splits snaps into notes to write and ids to delete. */
export function snapsToChanges(snaps: Snap[]): { changed: Note[]; deleted: NoteId[] } {
  return {
    changed: snaps.flatMap((s) => (s.note ? [s.note] : [])),
    deleted: snaps.flatMap((s) => (s.note ? [] : [s.id])),
  }
}
