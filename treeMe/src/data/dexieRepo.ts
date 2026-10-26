import Dexie, { type Table } from 'dexie'
import type { Context, Note, Tag } from '../core/types'
import type { Repository, Snapshot } from './repository'

class TreeMeDB extends Dexie {
  notes!: Table<Note, string>
  tags!: Table<Tag, string>
  contexts!: Table<Context, string>

  constructor(name: string) {
    super(name)
    this.version(1).stores({
      notes: 'id, status, updatedAt',
      tags: 'id, name',
      contexts: 'id',
    })
  }
}

export function createDexieRepository(name = 'treeme'): Repository {
  const db = new TreeMeDB(name)
  return {
    async load() {
      const [notes, tags, contexts] = await Promise.all([db.notes.toArray(), db.tags.toArray(), db.contexts.toArray()])
      return { notes, tags, contexts }
    },
    async putNotes(notes) {
      await db.notes.bulkPut(notes)
    },
    async deleteNote(id) {
      await db.notes.delete(id)
    },
    async putTags(tags) {
      await db.tags.bulkPut(tags)
    },
    async deleteTags(ids) {
      await db.tags.bulkDelete(ids)
    },
    async putContexts(contexts) {
      await db.contexts.bulkPut(contexts)
    },
    async replaceAll(snapshot: Snapshot) {
      await db.transaction('rw', db.notes, db.tags, db.contexts, async () => {
        await Promise.all([db.notes.clear(), db.tags.clear(), db.contexts.clear()])
        await Promise.all([
          db.notes.bulkPut(snapshot.notes),
          db.tags.bulkPut(snapshot.tags),
          db.contexts.bulkPut(snapshot.contexts),
        ])
      })
    },
  }
}
