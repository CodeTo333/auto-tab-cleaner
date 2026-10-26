import type { Context, Note, NoteId, Tag, TagId } from '../core/types'

export interface Snapshot {
  notes: Note[]
  tags: Tag[]
  contexts: Context[]
}

/** Storage boundary: Dexie on the web, SQLite or markdown files under Tauri later. */
export interface Repository {
  load(): Promise<Snapshot>
  putNotes(notes: Note[]): Promise<void>
  deleteNote(id: NoteId): Promise<void>
  putTags(tags: Tag[]): Promise<void>
  deleteTags(ids: TagId[]): Promise<void>
  putContexts(contexts: Context[]): Promise<void>
  /** Wipe everything and write `snapshot`. */
  replaceAll(snapshot: Snapshot): Promise<void>
}
