import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { createDexieRepository } from './dexieRepo'
import { seedContexts, seedNotes, seedTags } from './seed'

describe('dexie repository', () => {
  it('round-trips a snapshot and updates notes', async () => {
    const repo = createDexieRepository('treeme-test')
    await repo.replaceAll({ notes: seedNotes, tags: seedTags, contexts: seedContexts })
    let snap = await repo.load()
    expect(snap.notes).toHaveLength(seedNotes.length)
    expect(snap.tags).toHaveLength(seedTags.length)
    expect(snap.contexts[0].stack).toEqual(seedContexts[0].stack)

    await repo.putNotes([{ ...seedNotes[0], status: 'done' }])
    await repo.deleteNote('call-mom')
    snap = await repo.load()
    expect(snap.notes.find((n) => n.id === seedNotes[0].id)!.status).toBe('done')
    expect(snap.notes.some((n) => n.id === 'call-mom')).toBe(false)
  })
})
