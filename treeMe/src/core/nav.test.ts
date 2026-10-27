import { describe, expect, it } from 'vitest'
import { seedNotes } from '../data/seed'
import { buildGraph, CARD_H, CARD_W, computeLayout, emptyNav, leafRing, linkRing, navigate, softLeaves, stepLeaves, stepRing, navigateVisual, surroundLayout, surroundPos, withoutGhosts, type Motion, type NavState, type NoteId } from './index'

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

  it('] / [ go round every leaf of the cursor’s tree and back', () => {
    const tree = flow.trees.find((t) => t.includes('get-job'))!
    const leaves = tree.filter((id) => !flow.children.get(id)!.length)
    expect(leaves.length).toBeGreaterThan(1)
    const seen: NoteId[] = []
    let s = run(at('get-job'), 'nextLeaf')
    for (let i = 0; i < leaves.length; i++) {
      seen.push(s.cursor!)
      s = run(s, 'nextLeaf')
    }
    expect([...seen].sort()).toEqual([...leaves].sort())
    // Round once more: back at the first; [ walks the same ring backward.
    expect(s.cursor).toBe(seen[0])
    expect(run(at(seen[1]), 'prevLeaf').cursor).toBe(seen[0])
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

    it('with everywhere, h/j/k/l go to the nearest card that way on screen, in any tree', () => {
      const screen = { posOf: pos, order: sur.order, everywhere: true }
      const ids = [...flow.pos.keys()]
      for (const id of ids)
        for (const m of ['down', 'up', 'left', 'right'] as Motion[]) {
          const next = navigateVisual(flow, at(id), m, undefined, screen).cursor!
          if (next === id) continue
          const [d, side] = m === 'down' ? ['y', 'x'] : m === 'up' ? ['y', 'x'] : ['x', 'y']
          const sign = m === 'down' || m === 'right' ? 1 : -1
          const along = (o: NoteId) => sign * (pos(o)[d as 'x' | 'y'] - pos(id)[d as 'x' | 'y'])
          const score = (o: NoteId) => along(o) + 2 * Math.abs(pos(o)[side as 'x' | 'y'] - pos(id)[side as 'x' | 'y'])
          expect(along(next)).toBeGreaterThan(0)
          // Nothing that way scores better.
          const min = m === 'down' || m === 'up' ? CARD_H / 2 : CARD_W / 2
          for (const o of ids) if (o !== id && along(o) >= min) expect(score(o)).toBeGreaterThanOrEqual(score(next))
        }
    })

    it('with everywhere, gg / G go to the top / bottom of the on-screen column, across trees', () => {
      const screen = { posOf: pos, order: sur.order, everywhere: true }
      for (const id of flow.pos.keys()) {
        const col = [...flow.pos.keys()].filter((o) => Math.abs(pos(o).x - pos(id).x) < CARD_W / 2)
        const ys = col.map((o) => pos(o).y)
        expect(pos(navigateVisual(flow, at(id), 'first', undefined, screen).cursor!).y).toBe(Math.min(...ys))
        expect(pos(navigateVisual(flow, at(id), 'last', undefined, screen).cursor!).y).toBe(Math.max(...ys))
      }
      // The column spans more than the cursor's own tree somewhere.
      expect([...flow.pos.keys()].some((id) => treeOf(navigateVisual(flow, at(id), 'last', undefined, screen).cursor!) !== treeOf(id))).toBe(true)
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

describe('{ / } link ring', () => {
  const layout = computeLayout(graph, open, 'goal')
  it('goes clockwise: right side top to bottom, then left side bottom to top', () => {
    // Goal view: Edit dating profile photos has Photoshop editing on its left and three notes on its right.
    const ring = linkRing(layout, 'ps-dating-photos')
    const right = ring.filter((id) => layout.pos.get(id)!.layer > layout.pos.get('ps-dating-photos')!.layer)
    expect(new Set(right)).toEqual(new Set(['ps-skin', 'ps-lighting', 'ps-pick-photos']))
    expect(ring.slice(0, 3)).toEqual(right)
    expect(right.map((id) => layout.pos.get(id)!.y)).toEqual([...right.map((id) => layout.pos.get(id)!.y)].sort((a, b) => a - b))
    expect(ring.slice(3)).toEqual(['photoshop'])
  })
  it('} starts at the top right, { at the top left, and going round comes back to the card itself', () => {
    const ring = ['r1', 'r2', 'l2', 'l1']
    expect(stepRing('hub', ring, 'hub', 1)).toBe('r1')
    expect(stepRing('hub', ring, 'hub', -1)).toBe('l1')
    expect(stepRing('hub', ring, 'hub', 2)).toBe('r2')
    expect(stepRing('hub', ring, 'l1', 1)).toBe('hub')
    expect(stepRing('hub', ring, 'r1', -1)).toBe('hub')
    expect(stepRing('hub', ring, 'hub', 5)).toBe('hub')
    expect(stepRing('hub', ring, 'r2', 5)).toBe('r2')
    expect(stepRing('hub', [], 'hub', 1)).toBeNull()
  })
})

describe('] / [ leaf ring (Japan tree, goal view)', () => {
  const jp = new Set([...open].filter((id) => id.startsWith('jp-')))
  const L = computeLayout(graph, jp, 'goal', 4)
  const { ring, half } = leafRing(L, 'jp-move')
  const pos = (id: NoteId) => L.pos.get(id)!
  it('runs clockwise: top half left to right (each column top down), right side down, bottom half right to left (each column bottom up)', () => {
    const top = ring.filter((id) => half(id) === 'top')
    const right = ring.filter((id) => half(id) === 'right')
    const bottom = ring.filter((id) => half(id) === 'bottom')
    expect(ring).toEqual([...top, ...right, ...bottom])
    for (let i = 1; i < top.length; i++) {
      const [a, b] = [pos(top[i - 1]), pos(top[i])]
      expect(a.layer < b.layer || (a.layer === b.layer && a.y < b.y)).toBe(true)
    }
    for (let i = 1; i < right.length; i++) expect(pos(right[i]).y).toBeGreaterThan(pos(right[i - 1]).y)
    for (let i = 1; i < bottom.length; i++) {
      const [a, b] = [pos(bottom[i - 1]), pos(bottom[i])]
      expect(a.layer > b.layer || (a.layer === b.layer && a.y > b.y)).toBe(true)
    }
    expect(right.length).toBeGreaterThan(0)
    expect(top.length).toBeGreaterThan(0)
    expect(bottom.length).toBeGreaterThan(0)
  })
  it('] starts at the topmost leaf above, else in the nearest column to the right with one above', () => {
    for (const from of [...L.pos.keys()].filter((id) => jp.has(id))) {
      const next = stepLeaves(L, from, 1, 1, null)!.at
      const above = ring.filter((id) => half(id) !== 'bottom' && pos(id).layer >= pos(from).layer && pos(id).y < pos(from).y)
      if (!above.length) continue
      const col = Math.min(...above.map((id) => pos(id).layer))
      const want = above.filter((id) => pos(id).layer === col).sort((a, b) => pos(a).y - pos(b).y)[0]
      expect(next, from).toBe(want)
    }
  })
  it('[ starts at the bottommost leaf below, else in the nearest column to the left with one below', () => {
    for (const from of [...L.pos.keys()].filter((id) => jp.has(id))) {
      const next = stepLeaves(L, from, -1, 1, null)!.at
      const below = ring.filter((id) => half(id) !== 'top' && pos(id).layer <= pos(from).layer && pos(id).y > pos(from).y)
      if (!below.length) continue
      const col = Math.max(...below.map((id) => pos(id).layer))
      const want = below.filter((id) => pos(id).layer === col).sort((a, b) => pos(b).y - pos(a).y)[0]
      expect(next, from).toBe(want)
    }
  })
  it('after starting, both go clockwise: ] right along the top, [ left along the bottom; the other key steps back', () => {
    const go = (from: NoteId, key: 1 | -1, cycle: 1 | -1 | null) => stepLeaves(L, from, key, 1, cycle)!
    // ] from Pass JLPT N3: up, then on to the right.
    const a = go('jp-n3', 1, null)
    expect(a.cycle).toBe(1)
    const a2 = go(a.at, 1, a.cycle)
    expect(a2.at).toBe(ring[(ring.indexOf(a.at) + 1) % ring.length])
    expect(go(a2.at, -1, 1).at).toBe(a.at)
    // [ from Pass JLPT N3: the bottommost leaf below it, then left along the bottom.
    const b = go('jp-n3', -1, null)
    expect(b.at).toBe('jp-insurance')
    const b2 = go(b.at, -1, b.cycle)
    expect(b2.at).toBe(ring[(ring.indexOf(b.at) + 1) % ring.length])
    expect(pos(b2.at).layer <= pos(b.at).layer).toBe(true)
    expect(go(b2.at, 1, -1).at).toBe(b.at)
    // A count goes that many; all the way round comes back.
    expect(stepLeaves(L, a.at, 1, ring.length, 1)!.at).toBe(a.at)
    expect(stepLeaves(L, 'jp-n3', 1, 3, null)!.at).toBe(ring[(ring.indexOf(a.at) + 2) % ring.length])
  })
})

describe('] leaf ring: top / bottom by what sits above each leaf', () => {
  const jp = new Set([...open].filter((id) => id.startsWith('jp-')))
  it('Japan tree, goal, v3.1: transcript → kanji (the right edge) → the leaves under Write a rirekisho bottom up → culture → cost of living', () => {
    const L = computeLayout(graph, jp, 'goal', 3.1)
    let at: NoteId = 'jp-transcript'
    let cycle: 1 | -1 | null = null
    const seq: NoteId[] = []
    for (let i = 0; i < 6; i++) {
      const r: { at: NoteId; cycle: 1 | -1 } = stepLeaves(L, at, 1, 1, cycle)!
      at = r.at
      cycle = r.cycle
      seq.push(at)
    }
    expect(seq).toEqual(['jp-kanji', 'jp-tutor', 'jp-companies', 'jp-portfolio', 'jp-culture', 'jp-costs'])
  })
  it('a leaf is top only with nothing that goes on above it in its column', () => {
    for (const v of [3, 3.1, 4] as const) {
      const L = computeLayout(graph, jp, 'goal', v)
      const { ring, half } = leafRing(L, 'jp-move')
      for (const id of ring) {
        const p = L.pos.get(id)!
        const above = [...L.pos].some(([o, q]) => q.layer === p.layer && q.y < p.y && L.children.get(o)!.length) ||
          [...L.routes.values()].some((r) => r.some((q) => q.layer === p.layer && q.y < p.y))
        if (half(id) !== 'right') expect(half(id), `v${v} ${id}`).toBe(above ? 'bottom' : 'top')
      }
    }
  })
})

describe('soft leaves (links on only through completed notes)', () => {
  const jp = new Set([...open].filter((id) => id.startsWith('jp-')))
  const L = computeLayout(graph, jp, 'goal', 3.1)
  const soft = softLeaves(graph, L, jp, 'goal')
  it('finds Pass JLPT N4 (its dashed link to kanji runs through the finished N5), and nothing with an open note in between', () => {
    expect(soft.has('jp-n4')).toBe(true)
    expect(soft.has('jp-n3')).toBe(false)
    expect(soft.has('jp-move')).toBe(false)
    // With N5 shown (completed notes on), the link is direct and N4 is an ordinary note again.
    const all = new Set([...jp, 'jp-n5', 'jp-kana'])
    const Lall = computeLayout(graph, all, 'goal', 3.1)
    expect(softLeaves(graph, Lall, all, 'goal').has('jp-n4')).toBe(false)
  })
  it('counting them, ] goes transcript → kanji → tutor → companies → portfolio → N4 → culture', () => {
    let at: NoteId = 'jp-transcript'
    let cycle: 1 | -1 | null = null
    const seq: NoteId[] = []
    for (let i = 0; i < 6; i++) {
      const r: { at: NoteId; cycle: 1 | -1 } = stepLeaves(L, at, 1, 1, cycle, soft)!
      at = r.at
      cycle = r.cycle
      seq.push(at)
    }
    expect(seq).toEqual(['jp-kanji', 'jp-tutor', 'jp-companies', 'jp-portfolio', 'jp-n4', 'jp-culture'])
  })
})
