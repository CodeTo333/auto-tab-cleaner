import { create } from 'zustand'
import {
  addDependency,
  addTagParent as addTagParentIn,
  availability,
  buildGraph,
  buildTagIndex,
  completeNote,
  computeEffectiveTags,
  createNote,
  deleteTag as deleteTagIn,
  detachNote,
  emptyHistory,
  emptyNav,
  listMove,
  navigate,
  newId,
  normalizeTagName,
  record,
  removeDependency,
  removeTagParent as removeTagParentIn,
  renameTag as renameTagIn,
  reopenNote,
  snapsToChanges,
  tagNameProblem,
  updateNote,
  wouldCreateCycle,
  type CompleteMode,
  type Context,
  type Direction,
  type Graph,
  type History,
  type Motion,
  type NavState,
  type Note,
  type NoteId,
  type QueryContext,
  type Tag,
  type TagIndex,
  type TagId,
} from '../core'
import { createDexieRepository } from '../data/dexieRepo'
import type { Repository, Snapshot } from '../data/repository'
import { seedContexts, seedNotes, seedTags } from '../data/seed'
import { getTagRows, getView } from './view'

const repo: Repository = createDexieRepository()

export type Tab = 'tree' | 'search' | 'tags'

/** Asks the tag browser to start an edit on the tag under its cursor. */
export type TagAction = 'rename' | 'parent' | 'new'

export interface PendingCycle {
  noteId: NoteId
  depId: NoteId
  path: NoteId[]
}

export type PaletteMode =
  | { kind: 'jump' }
  /** Pick a note to link to `noteId`: as its dependency or as its after. */
  | { kind: 'link'; noteId: NoteId; as: 'dependency' | 'after' }

export type Offsets = Record<Direction, Record<NoteId, { x: number; y: number }>>

interface Derived {
  graph: Graph
  tagIndex: TagIndex
  effectiveTags: Map<NoteId, Set<TagId>>
}

export interface State extends Derived {
  loaded: boolean
  notes: Note[]
  tags: Tag[]
  contexts: Context[]

  tab: Tab
  /** The tree tab's filter. */
  query: string
  /** The search tab's query: the same tree view, but empty until this is filled in. */
  searchQuery: string
  /** Bumped to ask the search view to focus its input. */
  searchFocus: number
  /** Row key (tag path) of the tag browser's cursor. */
  tagCursor: string | null
  tagAction: { kind: TagAction; n: number } | null
  showCompleted: boolean
  direction: Direction
  /** The vim cursor; also the note shown in the editor panel. */
  selectedId: NoteId | null
  trail: NoteId[]
  navMemory: NavState['memory']
  panelOpen: boolean
  /** Bumped to ask the editor to focus its title. */
  editFocus: number
  /** Tree view shows only the tree containing this note. */
  isolateId: NoteId | null
  /** Bumped to ask the tree view to pan to a note. */
  centerRequest: { id: NoteId; n: number } | null
  /** Bumped to ask the tree view to reset its viewport. */
  viewportReset: number
  /** Asks the tree view to zoom by `steps` (negative = out); `n` makes each request new. */
  zoomRequest: { steps: number; n: number } | null
  /** F fits every card; zf (tree) fits only the cursor's tree. */
  fitRequest: { n: number; tree: boolean } | null
  /** Notes marked with `m`, kept in this browser. */
  marks: Record<NoteId, true>
  /** Tree views show only marked notes. */
  markedOnly: boolean
  /** The tag browser's search text, and a bump to focus its box. */
  tagFilter: string
  tagFilterFocus: number
  /** Where the user dragged cards, relative to their computed spot, per direction. */
  offsets: Offsets
  vimEditing: boolean
  palette: PaletteMode | null
  helpOpen: boolean
  /** The search syntax guide. */
  guideOpen: boolean
  settingsOpen: boolean
  /** Rebound keys: binding id → key sequence ('' = unbound). Kept in this browser. */
  keyOverrides: Record<string, string>
  pendingComplete: NoteId | null
  pendingCycle: PendingCycle | null
  /** Note waiting on the delete confirmation (Shift+X). */
  pendingDelete: NoteId | null
  history: History
  toast: { text: string; n: number } | null

  load(): Promise<void>
  resetToSeed(): Promise<void>
  setTab(tab: Tab): void
  focusSearch(): void
  setTagCursor(key: string | null): void
  requestTagAction(kind: TagAction): void
  /** Show the notes `#tag` matches, in the tree or the search view. */
  showTag(id: TagId, where: Tab): void
  setQuery(query: string): void
  setSearchQuery(query: string): void
  toggleShowCompleted(): void
  setDirection(direction: Direction): void
  /** Click: move the cursor there and open the editor (null clears both). */
  select(id: NoteId | null): void
  /** Vim motion over the current layout. */
  nav(motion: Motion, count?: number): void
  openPanel(focusTitle?: boolean): void
  closePanel(): void
  setIsolate(id: NoteId | null): void
  jumpTo(id: NoteId): void
  centerCursor(): void
  zoom(steps: number): void
  fitView(tree?: boolean): void
  toggleMark(id: NoteId): void
  clearMarks(): void
  toggleMarkedOnly(): void
  setTagFilter(text: string): void
  focusTagFilter(): void
  setOffset(id: NoteId, offset: { x: number; y: number }): void
  persistOffsets(): void
  resetLayout(): void
  setVimEditing(on: boolean): void
  openPalette(mode: PaletteMode): void
  closePalette(): void
  toggleHelp(): void
  toggleGuide(): void
  toggleSettings(): void
  /** Rebind a key; null puts back the default. */
  setKey(id: string, keys: string | null): void
  resetKeys(): void
  showToast(text: string): void

  /** Completes `id`, asking first (exception / cascade) if it's blocked. */
  requestComplete(id: NoteId): void
  complete(id: NoteId, mode: CompleteMode, groupId?: string): Promise<void>
  cancelComplete(): void
  reopen(id: NoteId): Promise<void>
  toggleDone(id: NoteId): void

  newNote(fields?: Partial<Note>): Promise<NoteId>
  /** New note linked to `anchor` as its dependency or as its after, in one undo step. */
  newLinkedNote(anchor: NoteId, as: 'dependency' | 'after'): Promise<NoteId>
  updateNote(id: NoteId, patch: Partial<Note>): Promise<void>
  deleteNote(id: NoteId): Promise<void>
  /** Asks before deleting; confirmDelete deletes and moves the cursor to a neighbour. */
  requestDelete(id: NoteId): void
  confirmDelete(): Promise<void>
  cancelDelete(): void
  /** Adds the dependency, or asks first if it would close a loop. */
  requestDependency(noteId: NoteId, depId: NoteId): void
  confirmCycle(): Promise<void>
  cancelCycle(): void
  removeDependency(noteId: NoteId, depId: NoteId): Promise<void>
  /** Returns the id of the tag with this name, creating it if needed. */
  ensureTag(name: string): Promise<TagId>
  /** New tag, optionally nested under `parentId`. Returns an error message instead if the name won't do. */
  createTag(name: string, parentId?: TagId): Promise<string | null>
  renameTag(id: TagId, name: string): Promise<string | null>
  addTagParent(id: TagId, parentId: TagId): Promise<string | null>
  removeTagParent(id: TagId, parentId: TagId): Promise<void>
  deleteTag(id: TagId): Promise<void>

  undo(): Promise<void>
  redo(): Promise<void>
}

function derive(notes: Note[], tags: Tag[]): Derived {
  const graph = buildGraph(notes)
  return { graph, tagIndex: buildTagIndex(tags), effectiveTags: computeEffectiveTags(graph) }
}

const seedSnapshot = (): Snapshot => ({ notes: seedNotes, tags: seedTags, contexts: seedContexts })

// Per-browser conveniences; everything still works if storage is unavailable.
const VIM_KEY = 'treeme.vimEditing'
const MARKS_KEY = 'treeme.marks'
const OFFSETS_KEY = 'treeme.offsets'
const KEYS_KEY = 'treeme.keys'
const readLocal = <T,>(key: string, fallback: T, parse: (raw: string) => T): T => {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : parse(raw)
  } catch {
    return fallback
  }
}
const writeLocal = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Won't persist; fine.
  }
}
const emptyOffsets = (): Offsets => ({ flow: {}, goal: {} })

const titleOf = (n: Note | undefined) => `“${n?.title || 'untitled'}”`

export const useStore = create<State>((set, get) => {
  const applySnapshot = (s: Snapshot) =>
    set({ ...s, ...derive(s.notes, s.tags), loaded: true, history: emptyHistory() })

  /**
   * Merge changed notes into state (removing `deleted`) and persist. With a
   * label, the change is recorded for undo.
   */
  const commitNotes = async (changed: Note[], deleted: NoteId[] = [], label?: string, key?: string, nextTags?: Tag[]) => {
    if (changed.length === 0 && deleted.length === 0 && !nextTags) return
    const prev = get()
    const byId = new Map(prev.notes.map((n) => [n.id, n]))

    if (label) {
      const ids = [...changed.map((n) => n.id), ...deleted]
      const entry = {
        label,
        key,
        at: Date.now(),
        before: ids.map((id) => ({ id, note: byId.get(id) ?? null })),
        after: [...changed.map((n) => ({ id: n.id, note: n })), ...deleted.map((id) => ({ id, note: null }))],
        ...(nextTags ? { tagsBefore: prev.tags, tagsAfter: nextTags } : {}),
      }
      set({ history: record(prev.history, entry) })
    }

    for (const id of deleted) byId.delete(id)
    for (const n of changed) byId.set(n.id, n)
    const notes = [...byId.values()]
    const tags = nextTags ?? prev.tags
    const gone = (id: NoteId | null) => id !== null && deleted.includes(id)
    set({
      notes,
      tags,
      ...derive(notes, tags),
      ...(gone(prev.selectedId) ? { selectedId: null, panelOpen: false } : {}),
      ...(gone(prev.isolateId) ? { isolateId: null } : {}),
    })
    await repo.putNotes(changed)
    for (const id of deleted) await repo.deleteNote(id)
    if (nextTags) {
      const kept = new Set(nextTags.map((t) => t.id))
      await repo.putTags(nextTags)
      await repo.deleteTags(prev.tags.filter((t) => !kept.has(t.id)).map((t) => t.id))
    }
  }

  const tagName = (id: TagId) => `#${get().tagIndex.byId.get(id)?.name ?? id}`

  const addDep = (noteId: NoteId, depId: NoteId) => {
    const g = get().graph
    return commitNotes(
      addDependency(g, noteId, depId, Date.now()),
      [],
      `Link ${titleOf(g.notes.get(noteId))} → ${titleOf(g.notes.get(depId))}`,
    )
  }

  const focusNew = (id: NoteId) => {
    get().jumpTo(id)
    set((s) => ({ panelOpen: true, editFocus: s.editFocus + 1 }))
  }

  return {
    loaded: false,
    notes: [],
    tags: [],
    contexts: [],
    ...derive([], []),

    tab: 'tree',
    query: '',
    searchQuery: '',
    searchFocus: 0,
    tagCursor: null,
    tagAction: null,
    showCompleted: false,
    direction: 'flow',
    selectedId: null,
    trail: [],
    navMemory: {},
    panelOpen: false,
    editFocus: 0,
    isolateId: null,
    centerRequest: null,
    viewportReset: 0,
    zoomRequest: null,
    fitRequest: null,
    marks: readLocal(MARKS_KEY, {}, (raw) => JSON.parse(raw) as Record<NoteId, true>),
    markedOnly: false,
    tagFilter: '',
    tagFilterFocus: 0,
    offsets: readLocal(OFFSETS_KEY, emptyOffsets(), (raw) => ({ ...emptyOffsets(), ...JSON.parse(raw) })),
    vimEditing: readLocal(VIM_KEY, true, (raw) => raw !== 'false'),
    palette: null,
    helpOpen: false,
    guideOpen: false,
    settingsOpen: false,
    keyOverrides: readLocal(KEYS_KEY, {}, (raw) => JSON.parse(raw) as Record<string, string>),
    pendingComplete: null,
    pendingCycle: null,
    pendingDelete: null,
    history: emptyHistory(),
    toast: null,

    async load() {
      let snapshot = await repo.load()
      if (snapshot.notes.length === 0) {
        snapshot = seedSnapshot()
        await repo.replaceAll(snapshot)
      }
      applySnapshot(snapshot)
    },

    async resetToSeed() {
      const snapshot = seedSnapshot()
      await repo.replaceAll(snapshot)
      applySnapshot(snapshot)
      set({ selectedId: null, panelOpen: false, isolateId: null, ...emptyNav(), navMemory: {}, offsets: emptyOffsets() })
      get().persistOffsets()
    },

    setTab: (tab) => set({ tab }),
    focusSearch: () => set((s) => ({ tab: 'search', searchFocus: s.searchFocus + 1 })),
    setTagCursor: (tagCursor) => set({ tagCursor }),
    requestTagAction: (kind) => set((s) => ({ tagAction: { kind, n: (s.tagAction?.n ?? 0) + 1 } })),
    showTag: (id, where) => {
      const name = get().tagIndex.byId.get(id)?.name
      if (!name) return
      set(where === 'search' ? { tab: where, searchQuery: `#${name}` } : { tab: where, query: `#${name}`, isolateId: null })
    },
    setQuery: (query) => set({ query }),
    setSearchQuery: (searchQuery) => set({ searchQuery }),
    toggleShowCompleted: () => set((s) => ({ showCompleted: !s.showCompleted })),
    setDirection: (direction) => set({ direction, trail: [], navMemory: {} }),
    select: (id) => set({ selectedId: id, trail: [], panelOpen: id !== null }),

    nav(motion, count) {
      const s = get()
      if (s.tab === 'tags') {
        const keys = getTagRows(s).map((r) => r.key)
        set({ tagCursor: listMove(keys, s.tagCursor, motion, count) })
        return
      }
      const next = navigate(getView(s).layout, { cursor: s.selectedId, trail: s.trail, memory: s.navMemory }, motion, count)
      set({ selectedId: next.cursor, trail: next.trail, navMemory: next.memory })
    },
    openPanel: (focusTitle) =>
      set((s) => (s.selectedId ? { panelOpen: true, editFocus: focusTitle ? s.editFocus + 1 : s.editFocus } : {})),
    closePanel: () => set({ panelOpen: false }),
    setIsolate: (isolateId) => set({ isolateId }),
    jumpTo: (id) =>
      set((s) => ({
        selectedId: id,
        trail: [],
        panelOpen: true,
        centerRequest: { id, n: (s.centerRequest?.n ?? 0) + 1 },
        // Make sure the note is actually on screen.
        showCompleted: s.showCompleted || s.graph.notes.get(id)?.status === 'done',
      })),
    fitView: (tree = false) => set((s) => ({ fitRequest: { n: (s.fitRequest?.n ?? 0) + 1, tree } })),
    toggleMark(id) {
      const marks = { ...get().marks }
      if (marks[id]) delete marks[id]
      else marks[id] = true
      // Unmarking the last note leaves marked-only mode, so the view isn't blank.
      const any = Object.keys(marks).some((m) => get().graph.notes.has(m))
      set({ marks, markedOnly: get().markedOnly && any })
      writeLocal(MARKS_KEY, JSON.stringify(marks))
    },
    clearMarks() {
      set({ marks: {}, markedOnly: false })
      writeLocal(MARKS_KEY, '{}')
    },
    toggleMarkedOnly() {
      const s = get()
      if (!s.markedOnly && !Object.keys(s.marks).some((m) => s.graph.notes.has(m))) {
        return s.showToast('Mark notes with m first')
      }
      set({ markedOnly: !s.markedOnly })
    },
    setTagFilter: (tagFilter) => set({ tagFilter }),
    focusTagFilter: () => set((s) => ({ tagFilterFocus: s.tagFilterFocus + 1 })),
    zoom: (steps) => set((s) => ({ zoomRequest: { steps, n: (s.zoomRequest?.n ?? 0) + 1 } })),
    centerCursor: () =>
      set((s) => (s.selectedId ? { centerRequest: { id: s.selectedId, n: (s.centerRequest?.n ?? 0) + 1 } } : {})),

    setOffset: (id, offset) =>
      set((s) => ({ offsets: { ...s.offsets, [s.direction]: { ...s.offsets[s.direction], [id]: offset } } })),
    persistOffsets: () => writeLocal(OFFSETS_KEY, JSON.stringify(get().offsets)),
    resetLayout() {
      set((s) => ({ offsets: { ...s.offsets, [s.direction]: {} }, viewportReset: s.viewportReset + 1 }))
      get().persistOffsets()
    },

    setVimEditing: (on) => {
      writeLocal(VIM_KEY, String(on))
      set({ vimEditing: on })
    },
    openPalette: (palette) => set({ palette }),
    closePalette: () => set({ palette: null }),
    toggleGuide: () => set((s) => ({ guideOpen: !s.guideOpen, helpOpen: false })),
    toggleSettings: () => set((s) => ({ settingsOpen: !s.settingsOpen, helpOpen: false, guideOpen: false })),
    setKey: (id, keys) => {
      const keyOverrides = { ...get().keyOverrides }
      if (keys === null) delete keyOverrides[id]
      else keyOverrides[id] = keys
      writeLocal(KEYS_KEY, JSON.stringify(keyOverrides))
      set({ keyOverrides })
    },
    resetKeys: () => {
      writeLocal(KEYS_KEY, '{}')
      set({ keyOverrides: {} })
    },
    toggleHelp: () => set((s) => ({ helpOpen: !s.helpOpen })),
    showToast: (text) => set((s) => ({ toast: { text, n: (s.toast?.n ?? 0) + 1 } })),

    requestComplete(id) {
      if (availability(get().graph, id) === 'blocked') set({ pendingComplete: id })
      else void get().complete(id, 'normal')
    },
    async complete(id, mode, groupId) {
      set({ pendingComplete: null })
      const note = get().graph.notes.get(id)
      const changed = completeNote(get().graph, id, mode, Date.now(), groupId)
      const extra = changed.length > 1 ? ` (+${changed.length - 1} upstream)` : ''
      const how = mode === 'exception' ? ' as exception' : ''
      const label = `Complete ${titleOf(note)}${how}${extra}`
      await commitNotes(changed, [], label)
      get().showToast(`${label} · u to undo`)
    },
    cancelComplete: () => set({ pendingComplete: null }),
    async reopen(id) {
      const label = `Reopen ${titleOf(get().graph.notes.get(id))}`
      await commitNotes(reopenNote(get().graph, id, Date.now()), [], label)
      get().showToast(`${label} · u to undo`)
    },
    toggleDone(id) {
      if (get().graph.notes.get(id)?.status === 'done') void get().reopen(id)
      else get().requestComplete(id)
    },

    async newNote(fields = {}) {
      const note = createNote(fields, Date.now())
      await commitNotes([note], [], 'New note')
      focusNew(note.id)
      return note.id
    },
    async newLinkedNote(anchor, as) {
      const note = createNote({}, Date.now())
      // A brand-new note can't close a loop, so no check needed.
      const graph = buildGraph([...get().notes, note])
      const link = as === 'dependency' ? addDependency(graph, anchor, note.id, Date.now()) : addDependency(graph, note.id, anchor, Date.now())
      const merged = new Map([[note.id, note], ...link.map((n) => [n.id, n] as const)])
      await commitNotes([...merged.values()], [], `New ${as} of ${titleOf(get().graph.notes.get(anchor))}`)
      focusNew(note.id)
      return note.id
    },
    async updateNote(id, patch) {
      const note = get().graph.notes.get(id)
      if (!note) return
      const fields = Object.keys(patch).sort().join(',')
      const label = patch.tags ? `Edit tags of ${titleOf(note)}` : `Edit ${titleOf(note)}`
      await commitNotes([updateNote(note, patch, Date.now())], [], label, `edit:${id}:${fields}`)
    },
    async deleteNote(id) {
      const { graph } = get()
      await commitNotes(detachNote(graph, id, Date.now()), [id], `Delete ${titleOf(graph.notes.get(id))}`)
      get().showToast(`Deleted ${titleOf(graph.notes.get(id))} · u to undo`)
    },

    requestDelete: (id) => set({ pendingDelete: id }),
    cancelDelete: () => set({ pendingDelete: null }),
    async confirmDelete() {
      const s = get()
      const id = s.pendingDelete
      set({ pendingDelete: null })
      if (!id) return
      // Keep the cursor nearby: the next note down the column, else up, else a linked note.
      const { layout } = getView(s)
      const p = layout.pos.get(id)
      const col = p ? layout.layers[p.layer] : []
      const i = col.indexOf(id)
      const near = col[i + 1] ?? col[i - 1] ?? layout.parents.get(id)?.[0] ?? layout.children.get(id)?.[0] ?? null
      const wasSelected = s.selectedId === id
      await get().deleteNote(id)
      if (wasSelected && near && get().graph.notes.has(near)) set({ selectedId: near, trail: [] })
    },

    requestDependency(noteId, depId) {
      const path = wouldCreateCycle(get().graph, noteId, depId)
      if (path) set({ pendingCycle: { noteId, depId, path } })
      else void addDep(noteId, depId)
    },
    async confirmCycle() {
      const pending = get().pendingCycle
      set({ pendingCycle: null })
      if (pending) await addDep(pending.noteId, pending.depId)
    },
    cancelCycle: () => set({ pendingCycle: null }),
    async removeDependency(noteId, depId) {
      const g = get().graph
      await commitNotes(
        removeDependency(g, noteId, depId, Date.now()),
        [],
        `Unlink ${titleOf(g.notes.get(noteId))} → ${titleOf(g.notes.get(depId))}`,
      )
    },

    async ensureTag(name) {
      const normalized = normalizeTagName(name)
      const existing = get().tagIndex.byName.get(normalized)
      if (existing) return existing.id
      // A renamed tag keeps its old id, so the name may be free while the id isn't.
      const id = get().tagIndex.byId.has(normalized) ? newId() : normalized
      const tag: Tag = { id, name: normalized, parentIds: [] }
      const tags = [...get().tags, tag]
      set({ tags, tagIndex: buildTagIndex(tags) })
      await repo.putTags([tag])
      return tag.id
    },

    async createTag(name, parentId) {
      const { tags, tagIndex } = get()
      const problem = tagNameProblem(tagIndex, name)
      if (problem) return problem
      const normalized = normalizeTagName(name)
      const id = tagIndex.byId.has(normalized) ? newId() : normalized
      const tag: Tag = { id, name: normalized, parentIds: parentId ? [parentId] : [] }
      await commitNotes([], [], `New tag #${normalized}`, undefined, [...tags, tag])
      const row = getTagRows(get()).find((r) => r.tag.id === id)
      if (row) set({ tagCursor: row.key })
      return null
    },
    async renameTag(id, name) {
      const { tags, tagIndex } = get()
      const problem = tagNameProblem(tagIndex, name, id)
      if (problem) return problem
      const before = tagName(id)
      if (before === `#${normalizeTagName(name)}`) return null
      await commitNotes([], [], `Rename ${before} → #${normalizeTagName(name)}`, undefined, renameTagIn(tags, id, name))
      return null
    },
    async addTagParent(id, parentId) {
      const { tags, tagIndex } = get()
      const next = addTagParentIn(tags, tagIndex, id, parentId)
      if (!next) return `${tagName(parentId)} is already inside ${tagName(id)}`
      await commitNotes([], [], `Nest ${tagName(id)} under ${tagName(parentId)}`, undefined, next)
      return null
    },
    async removeTagParent(id, parentId) {
      await commitNotes([], [], `Un-nest ${tagName(id)} from ${tagName(parentId)}`, undefined, removeTagParentIn(get().tags, id, parentId))
    },
    async deleteTag(id) {
      const { tags, notes } = get()
      const label = `Delete tag ${tagName(id)}`
      const next = deleteTagIn(tags, notes, id, Date.now())
      await commitNotes(next.notes, [], label, undefined, next.tags)
      get().showToast(`${label} · u to undo`)
    },

    async undo() {
      const { past, future } = get().history
      const entry = past[past.length - 1]
      if (!entry) return get().showToast('Nothing to undo')
      set({ history: { past: past.slice(0, -1), future: [...future, entry] } })
      const { changed, deleted } = snapsToChanges(entry.before)
      await commitNotes(changed, deleted, undefined, undefined, entry.tagsBefore)
      get().showToast(`Undid: ${entry.label}`)
    },
    async redo() {
      const { past, future } = get().history
      const entry = future[future.length - 1]
      if (!entry) return get().showToast('Nothing to redo')
      set({ history: { past: [...past, entry], future: future.slice(0, -1) } })
      const { changed, deleted } = snapsToChanges(entry.after)
      await commitNotes(changed, deleted, undefined, undefined, entry.tagsAfter)
      get().showToast(`Redid: ${entry.label}`)
    },
  }
})

export const selectQueryContext = (s: State): QueryContext => ({
  graph: s.graph,
  tags: s.tagIndex,
  effectiveTags: s.effectiveTags,
})
