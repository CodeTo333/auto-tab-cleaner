import { create } from 'zustand'
import {
  addDependency,
  addTagParent as addTagParentIn,
  availability,
  buildGraph,
  buildLinkIndex,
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
  searchNotes,
  navigateVisual,
  linkRing,
  stepLeaves,
  stepRing,
  CARD_H,
  CARD_W,
  canvasPos,
  type Layout,
  type LinkIndex,
  renamedLinks,
  resolveLink,
  nearestThatWay,
  type LayoutVersion,
  type TagMatch,
  surroundPos,
} from '../core'
import { createDexieRepository } from '../data/dexieRepo'
import type { Repository, Snapshot } from '../data/repository'
import { seedContexts, seedExtras, seedNotes, seedTags } from '../data/seed'
import { getSoftLeaves, getSurround, getTagRows, getView, graphPoints, viewKey } from './view'

const repo: Repository = createDexieRepository()

export type Tab = 'tree' | 'search' | 'tags' | 'graph'
/** Which lines the graph view draws: dependencies, `[[…]]` links, or both. */
export type GraphEdges = 'deps' | 'links' | 'both'
export const GRAPH_EDGES: GraphEdges[] = ['both', 'deps', 'links']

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
  /** Go to a note `noteId` links to with `[[…]]`, or one linking to it. */
  | { kind: 'wikilinks'; noteId: NoteId }

export type Offsets = Record<Direction, Record<NoteId, { x: number; y: number }>>

interface Derived {
  graph: Graph
  tagIndex: TagIndex
  effectiveTags: Map<NoteId, Set<TagId>>
  /** `[[Title]]` links between notes, both ways. */
  links: LinkIndex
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
  /** Bumped to focus the Tree tab's filter box. */
  filterFocus: number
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
  /** Focus as root: shows only this note and everything it depends on. */
  focusId: NoteId | null
  /** gf: the focus only trims the focused note's own tree; other trees stay shown. */
  focusOthers: boolean
  /** gf: notes that stay shown in the focused tree (marked when gf started or since; unmarking keeps them). */
  focusKeep: Set<NoteId>
  /** Space: notes hidden for now (most recent last). Separate from completed, so `.` leaves them alone. */
  tempHidden: NoteId[]
  /** Notes brought back with `(`, most recent last; `)` hides them again. */
  tempRedo: NoteId[]
  /** Every note hidden with Space this session, newest first: the header list's rows, which don't move when toggled. */
  tempList: NoteId[]
  /** zs: the tree containing this note sits in the middle, the other trees ring it. */
  surroundId: NoteId | null
  /** Where each note sat (zs) before `.` last changed what's shown, so the ring only moves trees that would overlap. */
  surroundPrev: Map<NoteId, { x: number; y: number }> | null
  /** How things sat the last time completed notes were shown / hidden, so `.` `.` puts them back. */
  dotMemory: { shown?: Places; hidden?: Places }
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
  /** Navigate between trees by what's on screen everywhere, not only with zs. Kept in this browser. */
  visualNav: boolean
  /** h/j/k/l always go to the nearest card that way on screen, inside trees too. Kept in this browser. */
  screenNav: boolean
  /** How trees are drawn (Settings → Tree layout). Kept in this browser. */
  layoutVersion: LayoutVersion
  /** Highlight the links into and out of the card the cursor is on. Kept in this browser. */
  hoverLinks: boolean
  graphEdges: GraphEdges
  /** Colours of the cursor's links: into it, out of it. Kept in this browser. */
  linkColors: LinkColors
  /** `[` / `]` also count cards whose dashed links only pass through completed notes as leaves. Kept in this browser. */
  softLeaves: boolean
  /** With softLeaves off, how those cards' available (blue) border looks. Kept in this browser. */
  softLeafLook: SoftLeafLook
  /** An "available" badge on cards you can do now, and its colour. Kept in this browser. */
  availableBadge: { on: boolean; color: string }
  /** How forgiving `#tag` is in queries (Settings → Tag matching). Kept in this browser. */
  tagMatch: TagMatch
  /** `(` shows the note again but leaves the cursor where it is. Kept in this browser. */
  unhideStays: boolean
  /** `{` / `}`: cycling through the links of `hub`; the cursor is on `at`. */
  linkCycle: { hub: NoteId; at: NoteId } | null
  /** `]` / `[` put the cursor on leaf `at`, in a cycle the key `by` started (1 = ], -1 = [). */
  leafCycle: { at: NoteId; by: 1 | -1 } | null
  pendingComplete: NoteId | null
  pendingCycle: PendingCycle | null
  /** Note waiting on the delete confirmation (Shift+X). */
  pendingDelete: NoteId | null
  /**
   * Notes completed while completed notes are hidden stay on screen (as done)
   * until the view itself changes, so finishing one doesn't reshuffle the cards.
   * `view` is the viewKey they were completed under.
   */
  lingering: { ids: Set<NoteId>; view: string }
  /**
   * Notes jumped to (a [[link]], the palette) that the filter, focus or
   * isolate would hide; they show anyway until the view changes.
   */
  revealed: { ids: Set<NoteId>; view: string }
  /** The last search used (palette pick or filter + Enter), which n / N step through. */
  lastSearch: string
  history: History
  toast: { text: string; n: number } | null

  load(): Promise<void>
  resetToSeed(): Promise<void>
  setTab(tab: Tab): void
  focusSearch(): void
  focusFilter(): void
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
  /** zs: surround the cursor's tree with the others; again on the same tree turns it off. */
  toggleSurround(): void
  setSurround(id: NoteId | null): void
  setIsolate(id: NoteId | null): void
  setFocus(id: NoteId | null, keepOthers?: boolean): void
  tempHide(): void
  tempUnhide(): void
  tempRehide(): void
  showTempHidden(): void
  /** Hide or show one note from the hidden list (the header dropdown). */
  setTempHidden(id: NoteId, hidden: boolean): void
  /** Forget the notes shown again, so the list only has what's hidden. */
  forgetTempShown(): void
  jumpTo(id: NoteId): void
  /** `}` / `{`: the next / previous card linked to the cursor's card (the one cycling started on). */
  cycleLinks(steps: number): void
  /** Ends a `{` / `}` cycle where the cursor is; false if none was going. */
  endLinkCycle(): boolean
  /** `]` (1) / `[` (-1), `count` times: the leaves around the cursor's tree. */
  cycleLeaves(key: 1 | -1, count: number): void
  setLastSearch(query: string): void
  /** n / N: the next / previous match of the last search (in the Search tab, its query). */
  searchNext(dir: 1 | -1, count?: number): void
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
  setVisualNav(on: boolean): void
  setScreenNav(on: boolean): void
  setLayoutVersion(v: LayoutVersion): void
  setHoverLinks(on: boolean): void
  /** The graph view's lines; with no argument, the next kind. */
  setGraphEdges(edges?: GraphEdges): void
  /** Change one of the cursor's link colours; null puts both back. */
  setLinkColors(colors: Partial<LinkColors> | null): void
  setUnhideStays(on: boolean): void
  setTagMatch(mode: TagMatch): void
  setSoftLeaves(on: boolean): void
  setSoftLeafLook(look: SoftLeafLook): void
  setAvailableBadge(badge: Partial<State['availableBadge']>): void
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
  /** After a rename from `oldTitle`: `[[oldTitle]]` links elsewhere follow the note. */
  renameLinks(id: NoteId, oldTitle: string): Promise<void>
  /** Follow a `[[title]]` link: go to its note, or make one with that title. */
  openLink(title: string): void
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
  return { graph, tagIndex: buildTagIndex(tags), effectiveTags: computeEffectiveTags(graph), links: buildLinkIndex(notes) }
}

const seedSnapshot = (): Snapshot => ({ notes: seedNotes, tags: seedTags, contexts: seedContexts })

/**
 * Dummy trees added after someone already had data: each is added once (even
 * if its notes are later deleted), skipping notes and tags that already exist.
 */
async function addSeedExtras(snapshot: Snapshot): Promise<Snapshot> {
  const done: string[] = readLocal(EXTRAS_KEY, [], (raw) => JSON.parse(raw) as string[])
  const todo = Object.entries(seedExtras).filter(([name]) => !done.includes(name))
  if (!todo.length) return snapshot
  const noteIds = new Set(snapshot.notes.map((n) => n.id))
  const tagIds = new Set(snapshot.tags.map((t) => t.id))
  const notes = todo.flatMap(([, x]) => x.notes).filter((n) => !noteIds.has(n.id))
  const tags = todo.flatMap(([, x]) => x.tags).filter((t) => !tagIds.has(t.id))
  if (notes.length) await repo.putNotes(notes)
  if (tags.length) await repo.putTags(tags)
  writeLocal(EXTRAS_KEY, JSON.stringify([...done, ...todo.map(([name]) => name)]))
  return { ...snapshot, notes: [...snapshot.notes, ...notes], tags: [...snapshot.tags, ...tags] }
}

// Per-browser conveniences; everything still works if storage is unavailable.
const VIM_KEY = 'treeme.vimEditing'
const MARKS_KEY = 'treeme.marks'
const OFFSETS_KEY = 'treeme.offsets'

type Pos = { x: number; y: number }
/**
 * Where notes sat: `tree` is each note's zs spot (before dragging), `card` each
 * dragged card's spot on screen, `linger` the just-completed notes whose spots were kept.
 */
interface Places {
  tree: Map<NoteId, Pos>
  card: Map<NoteId, Pos>
  linger: Set<NoteId>
}
const dotKey = (shown: boolean) => (shown ? 'shown' : 'hidden')
const forget = (mem: State['dotMemory'], id: NoteId): State['dotMemory'] => {
  const drop = (p?: Places) => {
    if (!p?.card.has(id)) return p
    const card = new Map(p.card)
    card.delete(id)
    return { ...p, card }
  }
  return { shown: drop(mem.shown), hidden: drop(mem.hidden) }
}
/** The card `{` / `}` are cycling around, while the cursor is still where they put it. */
export const cycleHub = (s: Pick<State, 'linkCycle' | 'selectedId'>) =>
  s.linkCycle && s.linkCycle.at === s.selectedId ? s.linkCycle.hub : null

const KEYS_KEY = 'treeme.keys'
const VISUAL_NAV_KEY = 'treeme.visualNav'
const SCREEN_NAV_KEY = 'treeme.screenNav'
const LAYOUT_VERSION_KEY = 'treeme.layoutVersion'
const HOVER_LINKS_KEY = 'treeme.hoverLinks'
const GRAPH_EDGES_KEY = 'treeme.graphEdges'
const LINK_COLORS_KEY = 'treeme.linkColors'
const UNHIDE_STAYS_KEY = 'treeme.unhideStays'
const TAG_MATCH_KEY = 'treeme.tagMatch'
const SOFT_LEAVES_KEY = 'treeme.softLeaves'
const SOFT_LEAF_LOOK_KEY = 'treeme.softLeafLook'
const AVAILABLE_BADGE_KEY = 'treeme.availableBadge'
/** dashed: a dashed blue border; plain: no blue border; same: blue like any available card. */
export type SoftLeafLook = 'dashed' | 'plain' | 'same'
export const DEFAULT_AVAILABLE_BADGE = { on: true, color: '#22c55e' }
const EXTRAS_KEY = 'treeme.seedExtras'
export interface LinkColors {
  in: string
  out: string
}
export const DEFAULT_LINK_COLORS: LinkColors = { in: '#38bdf8', out: '#34d399' }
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

/**
 * Where the cursor goes when its note disappears: the next note down its
 * column in the same tree (else up), else what comes after it, else before it,
 * else the next note down the whole column.
 */
const neighbourOf = (layout: Layout, id: NoteId): NoteId | null => {
  const p = layout.pos.get(id)
  if (!p) return null
  const tree = new Set(layout.trees.find((t) => t.includes(id)))
  const col = layout.layers[p.layer]
  const i = col.indexOf(id)
  const own = col.filter((n) => tree.has(n))
  const j = own.indexOf(id)
  return own[j + 1] ?? own[j - 1] ?? layout.children.get(id)?.[0] ?? layout.parents.get(id)?.[0] ?? col[i + 1] ?? col[i - 1] ?? null
}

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
      ...(gone(prev.focusId) ? { focusId: null } : {}),
      ...(gone(prev.surroundId) ? { surroundId: null } : {}),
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
    filterFocus: 0,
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
    focusId: null,
    focusOthers: false,
    focusKeep: new Set(),
    tempHidden: [],
    tempRedo: [],
    tempList: [],
    surroundId: null,
    surroundPrev: null,
    dotMemory: {},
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
    visualNav: readLocal(VISUAL_NAV_KEY, false, (raw) => raw === 'true'),
    screenNav: readLocal(SCREEN_NAV_KEY, false, (raw) => raw === 'true'),
    hoverLinks: readLocal(HOVER_LINKS_KEY, true, (raw) => raw !== 'false'),
    graphEdges: readLocal(GRAPH_EDGES_KEY, 'both' as GraphEdges, (raw) => (GRAPH_EDGES.includes(raw as GraphEdges) ? (raw as GraphEdges) : 'both')),
    linkColors: readLocal(LINK_COLORS_KEY, DEFAULT_LINK_COLORS, (raw) => ({ ...DEFAULT_LINK_COLORS, ...JSON.parse(raw) })),
    unhideStays: readLocal(UNHIDE_STAYS_KEY, false, (raw) => raw === 'true'),
    softLeaves: readLocal(SOFT_LEAVES_KEY, true, (raw) => raw !== 'false'),
    softLeafLook: readLocal(SOFT_LEAF_LOOK_KEY, 'dashed' as SoftLeafLook, (raw) => (['dashed', 'plain', 'same'].includes(raw) ? (raw as SoftLeafLook) : 'dashed')),
    availableBadge: readLocal(AVAILABLE_BADGE_KEY, DEFAULT_AVAILABLE_BADGE, (raw) => ({ ...DEFAULT_AVAILABLE_BADGE, ...JSON.parse(raw) })),
    tagMatch: readLocal(TAG_MATCH_KEY, 'standard' as TagMatch, (raw) => (['exact', 'standard', 'loose'].includes(raw) ? (raw as TagMatch) : 'standard')),
    layoutVersion: readLocal(LAYOUT_VERSION_KEY, 4 as LayoutVersion, (raw) => ([1, 2, 3, 3.1, 4].includes(Number(raw)) ? (Number(raw) as LayoutVersion) : 4)),
    keyOverrides: readLocal(KEYS_KEY, {}, (raw) => JSON.parse(raw) as Record<string, string>),
    linkCycle: null,
    leafCycle: null,
    pendingComplete: null,
    pendingCycle: null,
    pendingDelete: null,
    lingering: { ids: new Set(), view: '' },
    revealed: { ids: new Set(), view: '' },
    lastSearch: '',
    history: emptyHistory(),
    toast: null,

    async load() {
      let snapshot = await repo.load()
      if (snapshot.notes.length === 0) {
        snapshot = seedSnapshot()
        await repo.replaceAll(snapshot)
        writeLocal(EXTRAS_KEY, JSON.stringify(Object.keys(seedExtras)))
      } else snapshot = await addSeedExtras(snapshot)
      applySnapshot(snapshot)
    },

    async resetToSeed() {
      const snapshot = seedSnapshot()
      await repo.replaceAll(snapshot)
      applySnapshot(snapshot)
      set({ selectedId: null, panelOpen: false, isolateId: null, focusId: null, surroundId: null, dotMemory: {}, ...emptyNav(), navMemory: {}, offsets: emptyOffsets() })
      get().persistOffsets()
    },

    setTab: (tab) => set({ tab }),
    focusSearch: () => set((s) => ({ tab: 'search', searchFocus: s.searchFocus + 1 })),
    focusFilter: () => set((s) => ({ tab: s.tab === 'graph' ? 'graph' : 'tree', filterFocus: s.filterFocus + 1 })),
    setTagCursor: (tagCursor) => set({ tagCursor }),
    requestTagAction: (kind) => set((s) => ({ tagAction: { kind, n: (s.tagAction?.n ?? 0) + 1 } })),
    showTag: (id, where) => {
      const name = get().tagIndex.byId.get(id)?.name
      if (!name) return
      set(where === 'search' ? { tab: where, searchQuery: `#${name}` } : { tab: where, query: `#${name}`, isolateId: null, focusId: null })
    },
    setQuery: (query) => set({ query }),
    setSearchQuery: (searchQuery) => set({ searchQuery }),
    toggleShowCompleted() {
      // Cards that were dragged, and the trees ringed by zs, stay where they are
      // unless the notes appearing or disappearing would now overlap them. Where
      // things sat the last time this state was on wins, so `.` `.` puts every
      // card back.
      const s = get()
      const where = (st: State) => {
        // Spots come from the full layout: lingering notes are in it, at the same spots.
        const { layout, full } = getView(st)
        const sur = getSurround(st)
        return { layout, full, at: (id: NoteId) => (sur ? surroundPos(full, sur, id) : canvasPos(full, id)) }
      }
      const before = where(s)
      const old = s.offsets[s.direction]
      const abs = (p: Pos, o: Pos | undefined) => (o ? { x: p.x + o.x, y: p.y + o.y } : p)
      const now: Places = {
        tree: s.surroundId ? new Map([...before.full.pos.keys()].map((id) => [id, before.at(id)])) : new Map(),
        card: new Map(Object.keys(old).filter((id) => before.layout.pos.has(id)).map((id) => [id, abs(before.at(id), old[id])])),
        linger: s.lingering.view === viewKey(s) ? s.lingering.ids : new Set(),
      }
      const mem = s.dotMemory[dotKey(!s.showCompleted)]
      const surroundPrev = s.surroundId ? new Map([...now.tree, ...(mem?.tree ?? [])]) : null
      // Gaps left by notes completed earlier come back too, so the cards around them don't move.
      const view = viewKey({ ...s, showCompleted: !s.showCompleted })
      const lingering = mem?.linger.size ? { ids: mem.linger, view } : { ids: new Set<NoteId>(), view: '' }
      const next: State = { ...s, showCompleted: !s.showCompleted, lingering, surroundPrev }
      const after = where(next)

      const offsets = { ...old }
      const card = (id: NoteId) => abs(after.at(id), offsets[id])
      const overlaps = (a: Pos, b: Pos) => Math.abs(a.x - b.x) < CARD_W && Math.abs(a.y - b.y) < CARD_H
      for (const id of Object.keys(old)) {
        if (!after.layout.pos.has(id)) continue
        const spot = [mem?.card.get(id), now.card.get(id)].find(
          (p) => p && ![...after.layout.pos.keys()].some((o) => o !== id && overlaps(p, card(o))),
        )
        if (!spot) continue
        const a = after.at(id)
        offsets[id] = { x: spot.x - a.x, y: spot.y - a.y }
      }
      set({
        showCompleted: next.showCompleted,
        lingering: next.lingering,
        surroundPrev,
        dotMemory: { ...s.dotMemory, [dotKey(s.showCompleted)]: now },
        offsets: { ...s.offsets, [s.direction]: offsets },
      })
      get().persistOffsets()
    },
    setDirection: (direction) => set({ direction, trail: [], navMemory: {} }),
    select: (id) => set({ selectedId: id, trail: [], panelOpen: id !== null, linkCycle: null, leafCycle: null }),

    nav(motion, count) {
      const s = get()
      // While cycling with { / }, a movement key only ends the cycle, on the card you're on.
      if (s.tab !== 'tags' && get().endLinkCycle()) return
      if (s.tab === 'tags') {
        const keys = getTagRows(s).map((r) => r.key)
        set({ tagCursor: listMove(keys, s.tagCursor, motion, count) })
        return
      }
      // The graph: h/j/k/l go to the nearest dot that way; other motions don't apply.
      if (s.tab === 'graph') {
        const shown = [...graphPoints.keys()]
        let at = s.selectedId && graphPoints.has(s.selectedId) ? s.selectedId : null
        if (!at) at = shown[0] ?? null
        else if (motion === 'left' || motion === 'right' || motion === 'up' || motion === 'down')
          for (let i = 0; i < (count ?? 1); i++) at = nearestThatWay(graphPoints, at, motion) ?? at
        if (at) set({ selectedId: at, trail: [] })
        return
      }
      const { layout } = getView(s)
      const sur = getSurround(s)
      const from = { cursor: s.selectedId, trail: s.trail, memory: s.navMemory }
      // With zs on (or visual navigation picked), steps between trees follow
      // where the cards really are, drags included; with screen navigation, every step does.
      let next
      if (sur || s.visualNav || s.screenNav) {
        const offsets = s.offsets[s.direction]
        const posOf = (id: NoteId) => {
          const p = sur ? surroundPos(layout, sur, id) : canvasPos(layout, id)
          const o = offsets[id]
          return o ? { x: p.x + o.x, y: p.y + o.y } : p
        }
        next = navigateVisual(layout, from, motion, count, { posOf, order: sur ? sur.order : layout.trees, everywhere: s.screenNav })
      } else next = navigate(layout, from, motion, count)
      set({ selectedId: next.cursor, trail: next.trail, navMemory: next.memory, linkCycle: null, leafCycle: null })
    },
    openPanel: (focusTitle) =>
      set((s) => (s.selectedId ? { panelOpen: true, editFocus: focusTitle ? s.editFocus + 1 : s.editFocus } : {})),
    closePanel: () => set({ panelOpen: false }),
    setIsolate: (isolateId) => set({ isolateId }),
    setFocus: (focusId, keepOthers = false) =>
      set((s) => ({
        focusId,
        focusOthers: keepOthers,
        focusKeep: new Set(keepOthers ? Object.keys(s.marks) : []),
      })),
    tempHide() {
      const s = get()
      const id = s.selectedId
      if (!id || !getView(s).visible.has(id)) return
      const near = neighbourOf(getView(s).layout, id)
      set({ tempHidden: [...s.tempHidden, id], tempRedo: [], tempList: [id, ...s.tempList.filter((x) => x !== id)], selectedId: near, trail: [] })
      get().showToast(`Hid ${titleOf(s.graph.notes.get(id))} for now`)
    },
    tempUnhide() {
      const s = get()
      const hidden = s.tempHidden.filter((id) => s.graph.notes.has(id))
      const id = hidden.pop()
      if (!id) return get().showToast('Nothing hidden with Space')
      // With "( keeps the cursor" on, the note just comes back where it was.
      const stay = s.unhideStays && s.selectedId && getView(s).visible.has(s.selectedId)
      set((st) =>
        stay
          ? { tempHidden: hidden, tempRedo: [...s.tempRedo, id] }
          : { tempHidden: hidden, tempRedo: [...s.tempRedo, id], selectedId: id, trail: [], centerRequest: { id, n: (st.centerRequest?.n ?? 0) + 1 } },
      )
      get().showToast(`Showing ${titleOf(s.graph.notes.get(id))} again`)
    },
    tempRehide() {
      const s = get()
      const redo = s.tempRedo.filter((id) => s.graph.notes.has(id))
      const id = redo.pop()
      if (!id) return get().showToast('Nothing to hide again')
      const near = s.selectedId === id ? neighbourOf(getView(s).layout, id) : s.selectedId
      set({ tempHidden: [...s.tempHidden, id], tempRedo: redo, selectedId: near, trail: [] })
      get().showToast(`Hid ${titleOf(s.graph.notes.get(id))} again`)
    },
    showTempHidden: () => set((s) => ({ tempHidden: [], tempRedo: [...s.tempRedo, ...s.tempHidden] })),
    setTempHidden(id, hidden) {
      const s = get()
      const tempHidden = s.tempHidden.filter((x) => x !== id)
      const tempRedo = s.tempRedo.filter((x) => x !== id)
      if (hidden) {
        const near = s.selectedId === id ? neighbourOf(getView(s).layout, id) : s.selectedId
        set({ tempHidden: [...tempHidden, id], tempRedo, selectedId: near })
      } else set({ tempHidden, tempRedo: [...tempRedo, id] })
    },
    forgetTempShown: () => set((s) => ({ tempRedo: [], tempList: s.tempList.filter((id) => s.tempHidden.includes(id)) })),
    setSurround: (surroundId) => set({ surroundId, surroundPrev: null, dotMemory: {} }),
    toggleSurround() {
      const s = get()
      if (!s.selectedId) return s.nav('down')
      const { trees } = getView(s).layout
      const tree = trees.find((t) => t.includes(s.selectedId!))
      set({ surroundId: s.surroundId && tree?.includes(s.surroundId) ? null : s.selectedId, surroundPrev: null, dotMemory: {} })
    },
    cycleLinks(steps) {
      const s = get()
      const { layout } = getView(s)
      const on = cycleHub(s)
      const hub = on ?? s.selectedId
      if (!hub || !layout.pos.has(hub)) return s.nav('down')
      const ring = linkRing(layout, hub)
      const next = stepRing(hub, ring, on ? s.selectedId! : hub, steps)
      if (!next) return get().showToast('No links to or from this note')
      set({ selectedId: next, trail: [], linkCycle: { hub, at: next } })
      const name = titleOf(s.graph.notes.get(hub))
      get().showToast(next === hub ? `Back on ${name} (${ring.length} links)` : `Links of ${name}: ${ring.indexOf(next) + 1} / ${ring.length}`)
    },
    cycleLeaves(key, count) {
      const s = get()
      // Like any move, it ends a { / } cycle first.
      if (get().endLinkCycle()) return
      const { layout } = getView(s)
      const from = s.selectedId
      if (!from || !layout.pos.has(from)) return s.nav('down')
      const extra = s.softLeaves ? getSoftLeaves(s) : undefined
      const next = stepLeaves(layout, from, key, count, s.leafCycle?.at === from ? s.leafCycle.by : null, extra)
      if (!next) return
      set({ selectedId: next.at, trail: [], leafCycle: { at: next.at, by: next.cycle } })
    },
    endLinkCycle() {
      const s = get()
      if (!cycleHub(s)) return false
      set({ linkCycle: null, trail: [] })
      get().showToast(`Stopped cycling links of ${titleOf(s.graph.notes.get(s.linkCycle!.hub))}`)
      return true
    },
    jumpTo(id) {
      const s = get()
      // Make sure the note is actually on screen, even if the filter would hide it.
      const showCompleted = s.showCompleted || s.graph.notes.get(id)?.status === 'done'
      const next = { ...s, showCompleted, tempHidden: s.tempHidden.includes(id) ? s.tempHidden.filter((t) => t !== id) : s.tempHidden }
      const view = viewKey(next)
      const kept = s.revealed.view === view ? s.revealed.ids : new Set<NoteId>()
      const hidden = s.graph.notes.has(id) && !getView({ ...next, revealed: { ids: kept, view } }).visible.has(id)
      set({
        linkCycle: null,
        leafCycle: null,
        selectedId: id,
        trail: [],
        panelOpen: true,
        centerRequest: { id, n: (s.centerRequest?.n ?? 0) + 1 },
        showCompleted,
        tempHidden: next.tempHidden,
        revealed: { ids: hidden ? new Set([...kept, id]) : kept, view },
      })
      if (hidden) get().showToast(`Showing ${titleOf(s.graph.notes.get(id))} though the current view hides it`)
    },
    setLastSearch: (lastSearch) => set({ lastSearch: lastSearch.trim() }),
    searchNext(dir, count = 1) {
      const s = get()
      if (get().endLinkCycle()) return
      const query = s.tab === 'search' ? s.searchQuery.trim() : s.lastSearch
      if (!query) return s.showToast('Filter with / or search with Ctrl+K first; then n / N step through the matches')
      const ids = searchNotes(query, selectQueryContext(s))
      if (!ids.length) return s.showToast(`No notes match ${query}`)
      const at = s.selectedId ? ids.indexOf(s.selectedId) : -1
      const i =
        at < 0 ? (dir > 0 ? count - 1 : ids.length - count) : at + dir * count
      const k = ((i % ids.length) + ids.length) % ids.length
      const id = ids[k]
      set((s) => ({
        selectedId: id,
        trail: [],
        centerRequest: { id, n: (s.centerRequest?.n ?? 0) + 1 },
        showCompleted: s.showCompleted || s.graph.notes.get(id)?.status === 'done',
      }))
      s.showToast(`${query} · ${k + 1} of ${ids.length}`)
    },
    fitView: (tree = false) => set((s) => ({ fitRequest: { n: (s.fitRequest?.n ?? 0) + 1, tree } })),
    toggleMark(id) {
      const marks = { ...get().marks }
      if (marks[id]) delete marks[id]
      else marks[id] = true
      // gf keeps notes marked while it's on, even once they're unmarked.
      if (marks[id] && get().focusOthers) set({ focusKeep: new Set([...get().focusKeep, id]) })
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
      set((s) => ({
        offsets: { ...s.offsets, [s.direction]: { ...s.offsets[s.direction], [id]: offset } },
        // A card dragged by hand stays where it was put, not where `.` remembers it.
        dotMemory: forget(s.dotMemory, id),
      })),
    persistOffsets: () => writeLocal(OFFSETS_KEY, JSON.stringify(get().offsets)),
    resetLayout() {
      set((s) => ({ offsets: { ...s.offsets, [s.direction]: {} }, dotMemory: {}, viewportReset: s.viewportReset + 1 }))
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
    setVisualNav: (visualNav) => {
      writeLocal(VISUAL_NAV_KEY, String(visualNav))
      set({ visualNav })
    },
    setGraphEdges(edges) {
      const graphEdges = edges ?? GRAPH_EDGES[(GRAPH_EDGES.indexOf(get().graphEdges) + 1) % GRAPH_EDGES.length]
      writeLocal(GRAPH_EDGES_KEY, graphEdges)
      set({ graphEdges })
    },
    setHoverLinks: (hoverLinks) => {
      writeLocal(HOVER_LINKS_KEY, String(hoverLinks))
      set({ hoverLinks })
    },
    setLinkColors: (colors) => {
      const linkColors = colors ? { ...get().linkColors, ...colors } : DEFAULT_LINK_COLORS
      writeLocal(LINK_COLORS_KEY, JSON.stringify(linkColors))
      set({ linkColors })
    },
    setSoftLeaves: (softLeaves) => {
      writeLocal(SOFT_LEAVES_KEY, String(softLeaves))
      set({ softLeaves })
    },
    setSoftLeafLook: (softLeafLook) => {
      writeLocal(SOFT_LEAF_LOOK_KEY, softLeafLook)
      set({ softLeafLook })
    },
    setAvailableBadge: (badge) => {
      const availableBadge = { ...get().availableBadge, ...badge }
      writeLocal(AVAILABLE_BADGE_KEY, JSON.stringify(availableBadge))
      set({ availableBadge })
    },
    setTagMatch: (tagMatch) => {
      writeLocal(TAG_MATCH_KEY, tagMatch)
      set({ tagMatch })
    },
    setUnhideStays: (unhideStays) => {
      writeLocal(UNHIDE_STAYS_KEY, String(unhideStays))
      set({ unhideStays })
    },
    setLayoutVersion: (layoutVersion) => {
      writeLocal(LAYOUT_VERSION_KEY, String(layoutVersion))
      set({ layoutVersion })
    },
    setScreenNav: (screenNav) => {
      writeLocal(SCREEN_NAV_KEY, String(screenNav))
      set({ screenNav })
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
      // Finished notes disappear, but their spots are kept until the view
      // changes so the other cards don't move. The cursor steps to a neighbour.
      const s = get()
      let near: NoteId | null = null
      if (!s.showCompleted) {
        const view = viewKey(s)
        const ids = new Set(s.lingering.view === view ? s.lingering.ids : [])
        for (const n of changed) if (n.status === 'done') ids.add(n.id)
        set({ lingering: { ids, view } })
        if (s.selectedId && ids.has(s.selectedId)) {
          const { layout } = getView(s)
          // Step over notes completed in the same go.
          near = neighbourOf(layout, s.selectedId)
          if (near && ids.has(near)) near = [...layout.pos.keys()].find((n) => !ids.has(n)) ?? null
        }
      }
      await commitNotes(changed, [], label)
      if (near && get().selectedId === s.selectedId) set({ selectedId: near, trail: [] })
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
    async renameLinks(id, oldTitle) {
      const rewrites = renamedLinks(get().notes, id, oldTitle)
      if (!rewrites.length) return
      const now = Date.now()
      const g = get().graph
      await commitNotes(
        rewrites.map((r) => updateNote(g.notes.get(r.id)!, r.patch, now)),
        [],
        `Point links to ${titleOf(g.notes.get(id))} (was “${oldTitle}”)`,
      )
      get().showToast(`Updated ${rewrites.length} note${rewrites.length > 1 ? 's' : ''} linking to “${oldTitle}” · u to undo`)
    },
    openLink(title) {
      const id = resolveLink(get().links, title)
      if (id) get().jumpTo(id)
      else void get().newNote({ title: title.trim() })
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
      const near = neighbourOf(getView(s).layout, id)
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
  tagMatch: s.tagMatch,
})

// Lingering ends for good once the view changes (even if it changes back).
// Any other view change than `.` also lets zs ring the trees afresh.
let lastView = ''
useStore.subscribe((s) => {
  if (s.lingering.ids.size && s.lingering.view !== viewKey(s)) useStore.setState({ lingering: { ids: new Set(), view: '' } })
  if (s.revealed.ids.size && s.revealed.view !== viewKey(s)) useStore.setState({ revealed: { ids: new Set(), view: '' } })
  const view = viewKey({ ...s, showCompleted: false })
  if (view !== lastView) {
    lastView = view
    if (s.surroundPrev || s.dotMemory.shown || s.dotMemory.hidden) useStore.setState({ surroundPrev: null, dotMemory: {} })
  }
})
