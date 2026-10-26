import { describe, expect, it } from 'vitest'
import { seedContexts, seedNotes, seedTags } from '../data/seed'
import {
  availability,
  buildGraph,
  buildTagIndex,
  completeNote,
  dependencySubtree,
  computeEffectiveTags,
  filterNotes,
  findCycles,
  flowRoots,
  goalRoots,
  openUpstream,
  parseQuery,
  reopenNote,
  searchNotes,
  wouldCreateCycle,
  type Graph,
  type Note,
  type QueryContext,
} from './index'

const ctxFor = (notes: Note[]): QueryContext => {
  const graph = buildGraph(notes)
  return { graph, tags: buildTagIndex(seedTags), effectiveTags: computeEffectiveTags(graph) }
}
const seed = () => ctxFor(seedNotes)
const tagsOf = (ctx: QueryContext, id: string) => [...ctx.effectiveTags.get(id)!].sort()
const apply = (graph: Graph, patch: Note[]) => {
  const byId = new Map(graph.notes)
  for (const n of patch) byId.set(n.id, n)
  return buildGraph(byId.values())
}

describe('seed integrity', () => {
  it('every dependency, tag, and stack reference exists', () => {
    const ids = new Set(seedNotes.map((n) => n.id))
    const tagIds = new Set(seedTags.map((t) => t.id))
    expect(ids.size).toBe(seedNotes.length)
    for (const n of seedNotes) {
      for (const g of n.dependencyGroups) for (const d of g.deps) expect(ids, `${n.id} -> ${d.noteId}`).toContain(d.noteId)
      for (const t of n.tags) expect(tagIds, `${n.id} #${t}`).toContain(t)
    }
    for (const c of seedContexts) for (const id of c.stack) expect(ids).toContain(id)
  })
})

describe('graph', () => {
  it('derives afters from dependencies', () => {
    const { graph } = seed()
    expect([...graph.dependents.get('tattoo')!].sort()).toEqual(['tattoo-hellokitty', 'tattoo-spongebob'])
    expect(flowRoots(graph)).toContain('get-job')
    expect(goalRoots(graph)).toContain('photoshop')
    expect(flowRoots(graph)).toContain('groceries')
    expect(goalRoots(graph)).toContain('groceries')
  })

  it('focus as root: a note plus everything it depends on, transitively', () => {
    const { graph } = seed()
    const sub = dependencySubtree(graph, 'photoshop')
    expect(sub).toContain('photoshop')
    // Closed under dependencies, and nothing that merely depends on something inside.
    for (const id of sub) for (const d of graph.deps.get(id)!) expect(sub).toContain(d)
    const fromRoot = (id: string): boolean => id === 'photoshop' || [...graph.dependents.get(id)!].some((a) => sub.has(a) && fromRoot(a))
    for (const id of sub) expect(fromRoot(id)).toBe(true)
    expect(sub.size).toBeGreaterThan(1)
    expect(dependencySubtree(graph, 'groceries')).toEqual(new Set(['groceries']))
  })
})

describe('tag inheritance (flows toward dependencies)', () => {
  it('flow root carries every tag after it', () => {
    expect(tagsOf(seed(), 'get-job')).toEqual(['career', 'money', 'tattoo'])
  })
  it('own tags do not pass to afters', () => {
    expect(tagsOf(seed(), 'tattoo-spongebob')).toEqual(['tattoo'])
    expect(tagsOf(seed(), 'tattoo')).toEqual(['tattoo'])
  })
  it('goal subtasks carry the goal tags', () => {
    const ctx = seed()
    expect(tagsOf(ctx, 'ps-skin')).toEqual(['dating', 'photoshop'])
    expect(tagsOf(ctx, 'ps-luts')).toEqual(['photoshop'])
  })
  it('notes on a loop share tags', () => {
    const ctx = seed()
    expect(tagsOf(ctx, 'need-experience')).toEqual(tagsOf(ctx, 'need-internship'))
  })
  it('upstream trees inherit across links (option B)', () => {
    expect(tagsOf(seed(), 'animal-biology')).toEqual(['animals', 'dogs'])
  })
})

describe('status and completion', () => {
  it('blocked / available / done', () => {
    const { graph } = seed()
    expect(availability(graph, 'get-job')).toBe('available')
    expect(availability(graph, 'save-1500')).toBe('blocked')
    expect(availability(graph, 'ps-layers-panel')).toBe('done')
    expect(availability(graph, 'treeme-p1')).toBe('available')
  })

  it('OR groups: any satisfied group unlocks', () => {
    let { graph } = seed()
    expect(availability(graph, 'nyc-apartment')).toBe('blocked')
    graph = apply(graph, completeNote(graph, 'graduate-no-offer', 'normal', 1))
    expect(availability(graph, 'nyc-apartment')).toBe('blocked')
    graph = apply(graph, completeNote(graph, 'research-nyc-jobs', 'normal', 1))
    expect(availability(graph, 'nyc-apartment')).toBe('available')
  })

  it('normal completion of a blocked note throws', () => {
    const { graph } = seed()
    expect(() => completeNote(graph, 'save-1500', 'normal', 1)).toThrow(/blocked/)
  })

  it('exception completes without touching upstream and unblocks afters', () => {
    let { graph } = seed()
    const patch = completeNote(graph, 'save-1500', 'exception', 1)
    expect(patch.map((n) => [n.id, n.completion])).toEqual([['save-1500', 'exception']])
    graph = apply(graph, patch)
    expect(availability(graph, 'get-job')).toBe('available')
    expect(availability(graph, 'tattoo')).toBe('available')
  })

  it('cascade completes open upstream', () => {
    const { graph } = seed()
    expect(openUpstream(graph, 'tattoo').sort()).toEqual(['get-job', 'save-1500'])
    const patch = completeNote(graph, 'tattoo', 'cascade', 1)
    expect(patch.map((n) => n.id).sort()).toEqual(['get-job', 'save-1500', 'tattoo'])
  })

  it('cascade on OR groups follows the chosen group', () => {
    const { graph } = seed()
    expect(openUpstream(graph, 'nyc-apartment', 'no-offer').sort()).toEqual(['graduate-no-offer', 'research-nyc-jobs'])
    expect(openUpstream(graph, 'nyc-apartment').sort()).toEqual(['finish-semester', 'job-offer'])
  })

  it('cascade terminates on loops', () => {
    const { graph } = seed()
    expect(openUpstream(graph, 'need-experience')).toEqual(['need-internship'])
  })

  it('reopen clears completion', () => {
    const { graph } = seed()
    const [n] = reopenNote(graph, 'cook-stock', 2)
    expect(n.status).toBe('open')
    expect(n.completion).toBeUndefined()
  })
})

describe('cycles', () => {
  it('detects a would-be loop with its path', () => {
    const { graph } = seed()
    expect(wouldCreateCycle(graph, 'get-job', 'tattoo')).toEqual(['get-job', 'tattoo', 'save-1500', 'get-job'])
    expect(wouldCreateCycle(graph, 'tattoo', 'get-job')).toBeNull()
    expect(wouldCreateCycle(graph, 'call-mom', 'call-mom')).toEqual(['call-mom', 'call-mom'])
  })
  it('finds existing loops', () => {
    const cycles = findCycles(seed().graph).map((c) => c.sort())
    expect(cycles).toEqual([['need-experience', 'need-internship']])
  })
})

describe('query', () => {
  const q = (query: string) => filterNotes(query, seed()).sort()

  it('parses operators', () => {
    expect(parseQuery('#a #b || not c')).toEqual({
      kind: 'or',
      children: [
        { kind: 'and', children: [{ kind: 'tag', name: 'a' }, { kind: 'tag', name: 'b' }] },
        { kind: 'not', child: { kind: 'text', value: 'c' } },
      ],
    })
    expect(parseQuery('')).toEqual({ kind: 'all' })
    expect(parseQuery('#a && (#b or')).toBeTruthy()
  })

  it('AND narrows to the photoshop dating branch', () => {
    expect(q('#photoshop #dating')).toEqual(['ps-dating-photos', 'ps-layer-masks', 'ps-lighting', 'ps-pick-photos', 'ps-skin', 'ps-curves'].sort())
  })

  it('#dating also includes loose dating notes', () => {
    const r = q('#dating')
    expect(r).toContain('ps-skin')
    expect(r).toContain('article-first-message')
    expect(r).not.toContain('ps-luts')
  })

  it('#dogs && not #animals drops the animals tree', () => {
    expect(q('#dogs')).toContain('animal-biology')
    expect(q('#dogs && not #animals')).toEqual(['dog-adopt', 'dog-breeds', 'dog-find', 'dog-pick-breed'])
  })

  it('tag hierarchy: #skills includes photoshop and cooking', () => {
    const r = q('#skills')
    expect(r).toContain('ps-luts')
    expect(r).toContain('cook-knife')
    expect(r).not.toContain('get-job')
  })

  it('or, unknown tags, is: filters', () => {
    expect(q('#tattoo or #nyc')).toContain('nyc-apartment')
    expect(q('#nope')).toEqual([])
    expect(q('is:exception')).toEqual(['cook-stock'])
    expect(q('#cooking is:available')).toEqual(['cook-knife'])
  })

  it('bare words also match tag names, own tags ranked first', () => {
    const r = searchNotes('money', seed())
    expect(r).toEqual(expect.arrayContaining(['save-1500', 'two-jobs', 'get-job']))
    expect(r.slice(0, 2).sort()).toEqual(['save-1500', 'two-jobs'])
    expect(q('photosh')).toContain('ps-luts')
  })

  it('quick search finds the savings note by tag + word', () => {
    expect(searchNotes('#tattoo save', seed())[0]).toBe('save-1500')
  })
})
