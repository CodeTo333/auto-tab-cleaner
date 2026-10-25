import { describe, expect, it } from 'vitest'
import { seedNotes, seedTags } from '../data/seed'
import {
  addDependency,
  applyTagSuggestion,
  buildGraph,
  buildTagIndex,
  computeLayout,
  detachNote,
  removeDependency,
  tagSuggestions,
  toggleTaskLine,
  treeContaining,
  type Direction,
  type NoteId,
} from './index'

const graph = buildGraph(seedNotes)
const all = new Set(graph.notes.keys())
const layout = (visible: Set<NoteId> = all, dir: Direction = 'flow') => computeLayout(graph, visible, dir)
const layerOf = (l: ReturnType<typeof layout>, id: NoteId) => l.pos.get(id)!.layer

describe('layout', () => {
  it('flow: chain goes left to right', () => {
    const l = layout()
    expect(['get-job', 'save-1500', 'tattoo', 'tattoo-spongebob'].map((id) => layerOf(l, id))).toEqual([0, 1, 2, 3])
    expect(l.children.get('tattoo')).toHaveLength(2)
  })

  it('a note sits right of its deepest parent', () => {
    const flow = layout()
    expect(['treeme-p0', 'treeme-p1', 'treeme-p2', 'treeme-v1'].map((id) => layerOf(flow, id))).toEqual([0, 1, 2, 3])
    const goal = layout(all, 'goal')
    expect(['treeme-v1', 'treeme-p2', 'treeme-p1', 'treeme-p0'].map((id) => layerOf(goal, id))).toEqual([0, 1, 2, 3])
  })

  it('hidden intermediates become indirect edges', () => {
    const visible = new Set(all)
    visible.delete('save-1500')
    const l = layout(visible)
    expect(l.edges).toContainEqual({ from: 'get-job', to: 'tattoo', kind: 'indirect' })
    expect(layerOf(l, 'tattoo')).toBe(1)
  })

  it('a filtered-out upstream tree leaves the first visible note as root', () => {
    const visible = new Set(['dog-breeds', 'dog-pick-breed', 'dog-find', 'dog-adopt'])
    const l = layout(visible)
    expect(l.layers[0]).toEqual(['dog-breeds'])
    expect(l.trees).toHaveLength(1)
  })

  it('loops get one back edge and still lay out', () => {
    const l = layout()
    const loopEdges = l.edges.filter((e) => e.from.startsWith('need-') && e.to.startsWith('need-'))
    expect(loopEdges.map((e) => e.kind).sort()).toEqual(['back', 'direct'])
    expect(l.pos.has('need-experience') && l.pos.has('need-internship')).toBe(true)
  })

  it('every visible note is placed once, with no overlaps per column', () => {
    const l = layout()
    expect(l.pos.size).toBe(all.size)
    for (const col of l.layers) {
      const ys = col.map((id) => l.pos.get(id)!.y)
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(1 - 1e-9)
    }
  })

  it('separate trees are stacked; floating notes are their own tree', () => {
    const l = layout()
    expect(l.trees.some((t) => t.length === 1 && t[0] === 'groceries')).toBe(true)
  })
})

describe('treeContaining', () => {
  it('returns the whole connected tree, not just the chain', () => {
    expect([...treeContaining(graph, all, 'tattoo-spongebob')!].sort()).toEqual(
      ['get-job', 'save-1500', 'tattoo', 'tattoo-hellokitty', 'tattoo-spongebob'],
    )
  })
  it('respects the filter', () => {
    const visible = new Set(['dog-breeds', 'dog-pick-breed', 'dog-find', 'dog-adopt', 'groceries'])
    expect(treeContaining(graph, visible, 'dog-find')!.size).toBe(4)
    expect(treeContaining(graph, visible, 'tattoo')).toBeNull()
  })
})

describe('mutations', () => {
  it('add / remove dependency', () => {
    const [n] = addDependency(graph, 'call-mom', 'groceries', 1)
    expect(n.dependencyGroups).toEqual([{ id: 'main', deps: [{ noteId: 'groceries' }] }])
    expect(addDependency(graph, 'save-1500', 'get-job', 1)).toEqual([])
    const [r] = removeDependency(graph, 'save-1500', 'get-job', 1)
    expect(r.dependencyGroups).toEqual([])
  })

  it('removing the last dep of one OR group drops that group', () => {
    const [r] = removeDependency(graph, 'nyc-apartment', 'job-offer', 1)
    expect(r.dependencyGroups.map((g) => g.id)).toEqual(['offer', 'no-offer'])
    const g2 = buildGraph(seedNotes.map((n) => (n.id === r.id ? r : n)))
    const [r2] = removeDependency(g2, 'nyc-apartment', 'finish-semester', 1)
    expect(r2.dependencyGroups.map((g) => g.id)).toEqual(['no-offer'])
  })

  it('detach removes references to a deleted note', () => {
    expect(detachNote(graph, 'tattoo', 1).map((n) => n.id).sort()).toEqual(['tattoo-hellokitty', 'tattoo-spongebob'])
  })
})

describe('tag suggestions', () => {
  const index = buildTagIndex(seedTags)
  it('# lists everything; #photosh narrows to photoshop', () => {
    expect(tagSuggestions('#', 1, index)!.items).toHaveLength(seedTags.length)
    const s = tagSuggestions('#dogs && #photosh', 17, index)!
    expect(s.items.map((i) => i.tag.id)).toEqual(['photoshop'])
    expect(s.items[0].path).toBe('skills › photoshop')
    expect(s.range).toEqual([9, 17])
  })
  it('prefix matches before substring matches', () => {
    expect(tagSuggestions('#s', 2, index)!.items.slice(0, 2).map((i) => i.tag.id)).toEqual(['school', 'skills'])
  })
  it('handles negation and non-tag words', () => {
    expect(tagSuggestions('not -#anim', 10, index)!.items.map((i) => i.tag.id)).toEqual(['animals'])
    expect(tagSuggestions('save', 4, index)).toBeNull()
  })
  it('applies a suggestion', () => {
    const s = tagSuggestions('#photosh && x', 8, index)!
    expect(applyTagSuggestion('#photosh && x', s.range, s.items[0].tag)).toEqual({ value: '#photoshop && x', caret: 11 })
  })
})

describe('markdown', () => {
  it('toggles task lines', () => {
    expect(toggleTaskLine('- [ ] a\n- [x] b', 1)).toBe('- [x] a\n- [x] b')
    expect(toggleTaskLine('- [ ] a\n- [x] b', 2)).toBe('- [ ] a\n- [ ] b')
    expect(toggleTaskLine('plain', 1)).toBe('plain')
  })
})
