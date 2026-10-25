import { create } from 'zustand'
import {
  buildGraph,
  buildTagIndex,
  completeNote,
  computeEffectiveTags,
  reopenNote,
  type CompleteMode,
  type Context,
  type Graph,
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

const repo: Repository = createDexieRepository()

interface Derived {
  graph: Graph
  tagIndex: TagIndex
  effectiveTags: Map<NoteId, Set<TagId>>
}

interface State extends Derived {
  loaded: boolean
  notes: Note[]
  tags: Tag[]
  contexts: Context[]
  query: string
  showCompleted: boolean

  load(): Promise<void>
  resetToSeed(): Promise<void>
  setQuery(query: string): void
  toggleShowCompleted(): void
  complete(id: NoteId, mode: CompleteMode, groupId?: string): Promise<void>
  reopen(id: NoteId): Promise<void>
}

function derive(notes: Note[], tags: Tag[]): Derived {
  const graph = buildGraph(notes)
  return { graph, tagIndex: buildTagIndex(tags), effectiveTags: computeEffectiveTags(graph) }
}

const seedSnapshot = (): Snapshot => ({ notes: seedNotes, tags: seedTags, contexts: seedContexts })

export const useStore = create<State>((set, get) => {
  const applySnapshot = (s: Snapshot) => set({ ...s, ...derive(s.notes, s.tags), loaded: true })

  /** Merge changed notes into state and persist them. */
  const commitNotes = async (changed: Note[]) => {
    if (changed.length === 0) return
    const byId = new Map(get().notes.map((n) => [n.id, n]))
    for (const n of changed) byId.set(n.id, n)
    const notes = [...byId.values()]
    set({ notes, ...derive(notes, get().tags) })
    await repo.putNotes(changed)
  }

  return {
    loaded: false,
    notes: [],
    tags: [],
    contexts: [],
    query: '',
    showCompleted: false,
    ...derive([], []),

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
    },

    setQuery: (query) => set({ query }),
    toggleShowCompleted: () => set((s) => ({ showCompleted: !s.showCompleted })),

    async complete(id, mode, groupId) {
      await commitNotes(completeNote(get().graph, id, mode, Date.now(), groupId))
    },

    async reopen(id) {
      await commitNotes(reopenNote(get().graph, id, Date.now()))
    },
  }
})

export const selectQueryContext = (s: State): QueryContext => ({
  graph: s.graph,
  tags: s.tagIndex,
  effectiveTags: s.effectiveTags,
})
