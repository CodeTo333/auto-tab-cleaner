import { describe, expect, it } from 'vitest'
import { seedNotes } from '../data/seed'
import { emptyHistory, record, snapsToChanges, type HistoryEntry } from './index'

const note = seedNotes[0]
const entry = (over: Partial<HistoryEntry>): HistoryEntry => ({
  label: 'x',
  at: 0,
  before: [{ id: note.id, note }],
  after: [{ id: note.id, note: { ...note, status: 'done' } }],
  ...over,
})

describe('history', () => {
  it('records and clears redo on a new change', () => {
    let h = record(emptyHistory(), entry({}))
    h = { past: [], future: h.past }
    h = record(h, entry({ at: 10 }))
    expect(h.past).toHaveLength(1)
    expect(h.future).toHaveLength(0)
  })

  it('coalesces same-key edits close in time, keeping the oldest before', () => {
    const v1 = { ...note, title: 'a' }
    const v2 = { ...note, title: 'ab' }
    let h = record(emptyHistory(), entry({ key: 'edit', at: 0, after: [{ id: note.id, note: v1 }] }))
    h = record(h, entry({ key: 'edit', at: 500, before: [{ id: note.id, note: v1 }], after: [{ id: note.id, note: v2 }] }))
    expect(h.past).toHaveLength(1)
    expect(h.past[0].before[0].note).toBe(note)
    expect(h.past[0].after[0].note).toBe(v2)
    // Too far apart: separate entries.
    h = record(h, entry({ key: 'edit', at: 5000 }))
    expect(h.past).toHaveLength(2)
  })

  it('snaps split into writes and deletes', () => {
    expect(snapsToChanges([{ id: 'a', note: null }, { id: note.id, note }])).toEqual({ changed: [note], deleted: ['a'] })
  })
})
