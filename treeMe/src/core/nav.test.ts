import { describe, expect, it } from 'vitest'
import { seedNotes } from '../data/seed'
import { buildGraph, computeLayout, emptyNav, navigate, navigateVisual, surroundLayout, surroundPos, withoutGhosts, type Motion, type NavState, type NoteId } from './index'

const graph = buildGraph(seedNotes)
const open = new Set(seedNotes.filter((n) => n.status === 'open').map((n) => n.id))
const flow = computeLayout(graph, open, 'flow')
const at = (cursor: NoteId, trail: NoteId[] = []): NavState => ({ cursor, trail, memory: {} })
const run = (state: NavState, ...motions: (Motion | [Motion, number])[]) =>
  motions.reduce((s, m) => (Array.isArray(m) ? navigate(flow, s, m[0], m[1]) : navigate(flow, s, m)), state)

describe('vim navigation', () => {
  const all = new Set(seedNotes.map((n) => n.id))
  const goal = computeLayout(graph, all, 'goal')
  const runGoal = (state: NavState, ...motions: Motion[]) => motions.reduce((s, m) => navigate(goal, s, m), state)

  it('first key with no cursor lands on the first root', () => {
    expect(navigate(flow, emptyNav(), 'down').cursor).toBe(flow.layers[0][0])
  })

  it('l and h move exactly one column (Cooking → Omelette → Knife skills)', () => {
    const s = runGoal(at('cooking'), 'right')
    expect(s.cursor).toBe('cook-omelette')
    expect(runGoal(s, 'right').cursor).toBe('cook-knife')
    expect(runGoal(s, 'right', 'left').cursor).toBe('cook-omelette')
    expect(runGoal(s, 'right', 'left', 'left').cursor).toBe('cooking')
    // Knife skills' only parent in the column to its left is Omelette or stock, never Cooking.
    expect(goal.pos.get(runGoal(at('cook-knife'), 'left').cursor!)!.layer).toBe(goal.pos.get('cook-knife')!.layer - 1)
  })

  it('every h / l lands in the neighbouring column, even with no link there', () => {
    for (const id of goal.pos.keys()) {
      const layer = goal.pos.get(id)!.layer
      const r = runGoal(at(id), 'right').cursor!
      if (goal.layers[layer + 1]?.length) expect(goal.pos.get(r)!.layer).toBe(layer + 1)
      else expect(r).toBe(id)
      const l = runGoal(at(id), 'left').cursor!
      if (layer > 0) expect(goal.pos.get(l)!.layer).toBe(layer - 1)
      else expect(l).toBe(id)
    }
  })

  it('j / k walk the whole column, across trees', () => {
    const col = flow.layers[1]
    expect(run(at(col[0]), 'down').cursor).toBe(col[1])
    expect(run(at(col[0]), ['down', col.length + 5]).cursor).toBe(col[col.length - 1])
    expect(run(at(col[1]), 'up').cursor).toBe(col[0])
  })

  it('J / K move among notes with the same parent', () => {
    const kids = flow.children.get('tattoo')!
    const s = run(at('tattoo', ['get-job', 'save-1500']), 'right')
    expect(s.cursor).toBe(kids[0])
    expect(run(s, 'siblingDown').cursor).toBe(kids[1])
    expect(run(s, 'siblingDown', 'siblingDown').cursor).toBe(kids[1])
  })

  it('l returns to the child it left from', () => {
    const kids = flow.children.get('tattoo')!
    const s = run(at(kids[1]), 'left')
    expect(s.cursor).toBe('tattoo')
    expect(run(s, 'right').cursor).toBe(kids[1])
  })

  it('counts repeat motions', () => {
    expect(run(at('get-job'), ['right', 3]).cursor).toBe(flow.children.get('tattoo')![0])
    expect(run(at('tattoo-spongebob', ['get-job', 'save-1500', 'tattoo']), ['left', 2]).cursor).toBe('save-1500')
  })

  it('h retraces the trail through a note with several parents', () => {
    const parents = flow.parents.get('nyc-apartment')!
    const layer = flow.pos.get('nyc-apartment')!.layer - 1
    const near = parents.filter((p) => flow.pos.get(p)!.layer === layer)
    const s = run(at(near[near.length - 1]), 'right')
    expect(s.cursor).toBe('nyc-apartment')
    expect(run(s, 'left').cursor).toBe(near[near.length - 1])
    expect(run(at('nyc-apartment'), 'left').cursor).toBe(near[0])
  })

  it('gg / G / count G pick within the column', () => {
    const roots = flow.layers[0]
    expect(run(at(roots[3]), 'first').cursor).toBe(roots[0])
    expect(run(at(roots[0]), 'last').cursor).toBe(roots[roots.length - 1])
    expect(run(at(roots[0]), ['last', 2]).cursor).toBe(roots[1])
  })

  it('] / [ cycle through the leaves of the cursor’s tree', () => {
    const tree = flow.trees.find((t) => t.includes('get-job'))!
    const leaves = tree.filter((id) => !flow.children.get(id)!.length)
    expect(leaves.length).toBeGreaterThan(1)
    const seen = new Set<NoteId>()
    let s = at('get-job')
    for (let i = 0; i < leaves.length; i++) {
      s = run(s, 'nextLeaf')
      seen.add(s.cursor!)
    }
    expect([...seen].sort()).toEqual([...leaves].sort())
    // One more wraps to the first leaf again; [ goes back.
    const first = run(at('get-job'), 'nextLeaf').cursor!
    expect(run(s, 'nextLeaf').cursor).toBe(first)
    const second = run(at(first), 'nextLeaf').cursor!
    expect(run(at(second), 'prevLeaf').cursor).toBe(first)
    expect(run(at(first), 'prevLeaf').cursor).toBe(s.cursor)
  })

  it('H / L go to the first / last column of the cursor’s tree', () => {
    const tree = flow.trees.find((t) => t.includes('get-job'))!
    const layers = tree.map((id) => flow.pos.get(id)!.layer)
    const end = run(at('get-job'), 'treeEnd').cursor!
    expect(tree).toContain(end)
    expect(flow.pos.get(end)!.layer).toBe(Math.max(...layers))
    const start = run(at(end), 'treeStart').cursor!
    expect(tree).toContain(start)
    expect(flow.pos.get(start)!.layer).toBe(Math.min(...layers))
  })

  it('} / { jump between tree roots', () => {
    const s = run(at(flow.trees[0][0]), 'nextTree')
    expect(flow.trees[1]).toContain(s.cursor)
    expect(flow.pos.get(s.cursor!)!.layer).toBe(0)
    expect(flow.trees[0]).toContain(run(s, 'prevTree').cursor)
  })

  it('a filtered-out cursor resets to the first root', () => {
    expect(navigate(flow, at('ps-layers-panel'), 'down').cursor).toBe(flow.layers[0][0])
  })

  describe('with zs on', () => {
    const sur = surroundLayout(flow, 'get-job')!
    const treeOf = (id: NoteId) => flow.trees.findIndex((t) => t.includes(id))
    const center = flow.trees[treeOf('get-job')]
    const go = (from: NoteId, m: Motion) => navigateVisual(flow, at(from), m, undefined, { posOf: (id) => surroundPos(flow, sur, id), order: sur.order }).cursor!
    const pos = (id: NoteId) => surroundPos(flow, sur, id)

    it('moves inside the tree exactly as usual', () => {
      // get-job → right stays on the same tree's next column.
      expect(go('get-job', 'right')).toBe(navigate(flow, at('get-job'), 'right').cursor)
      for (const id of center) for (const m of ['nextLeaf', 'treeEnd', 'siblingDown'] as Motion[]) expect(center).toContain(go(id, m))
    })

    it('stepping off a tree goes to the nearest card that way on screen', () => {
      for (const id of center) {
        const col = center.filter((c) => flow.pos.get(c)!.layer === flow.pos.get(id)!.layer).sort((a, b) => flow.pos.get(a)!.y - flow.pos.get(b)!.y)
        if (col[col.length - 1] !== id) continue
        const next = go(id, 'down')
        if (next === id) continue
        expect(center).not.toContain(next)
        expect(pos(next).y).toBeGreaterThan(pos(id).y)
      }
      const left = go('get-job', 'left')
      if (left !== 'get-job') {
        expect(center).not.toContain(left)
        expect(pos(left).x).toBeLessThan(pos('get-job').x)
      }
    })

    it('} / { walk the trees from the middle outward', () => {
      expect(flow.trees[treeOf(go('get-job', 'nextTree'))]).toBe(sur.order[1])
      expect(flow.trees[treeOf(go(go('get-job', 'nextTree'), 'prevTree'))]).toBe(sur.order[0])
    })
  })

  describe('with a just-completed note taken out', () => {
    // save-1500 sits between get-job and the tattoo notes.
    const ghosts = new Set(['save-1500'])
    const g = withoutGhosts(flow, ghosts)

    it('keeps every other note exactly where it was', () => {
      for (const [id, p] of g.pos) expect([p.layer, p.y]).toEqual([flow.pos.get(id)!.layer, flow.pos.get(id)!.y])
      expect(g.pos.has('save-1500')).toBe(false)
    })

    it('links around the hole and lets l cross it', () => {
      const after = flow.children.get('save-1500')!
      expect(g.children.get('get-job')).toEqual(expect.arrayContaining(after))
      expect(g.edges.some((e) => e.from === 'get-job' && after.includes(e.to) && e.kind === 'indirect')).toBe(true)
      expect(after).toContain(navigate(g, at('get-job'), 'right').cursor)
    })
  })
})
