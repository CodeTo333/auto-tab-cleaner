import { describe, expect, it } from 'vitest'
import { seedNotes } from '../data/seed'
import { buildGraph, CARD_H, computeLayout, GAP_Y, type Direction, type Layout, type LayoutVersion } from './index'

const graph = buildGraph(seedNotes)
const all = new Set(seedNotes.map((n) => n.id))
const open = new Set(seedNotes.filter((n) => n.status === 'open').map((n) => n.id))
const layoutsFor = (v: LayoutVersion): [string, Layout][] =>
  (['flow', 'goal'] as Direction[]).flatMap((d) => [
    [`v${v} ${d}, all`, computeLayout(graph, all, d, v)] as [string, Layout],
    [`v${v} ${d}, open`, computeLayout(graph, open, d, v)] as [string, Layout],
  ])
const layouts = [...layoutsFor(3), ...layoutsFor(3.1), ...layoutsFor(4)]
const routed = [...layoutsFor(2), ...layouts]
const ROW = CARD_H + GAP_Y

describe('links that skip columns (§5b)', () => {
  it('get one route point per skipped column, and only those links do', () => {
    for (const [, layout] of routed) {
      for (const e of layout.edges) {
        const span = layout.pos.get(e.to)!.layer - layout.pos.get(e.from)!.layer
        const route = layout.routes.get(`${e.from}->${e.to}`)
        if (e.kind === 'back' || span < 2) expect(route).toBeUndefined()
        else expect(route!.map((p) => p.layer)).toEqual(Array.from({ length: span - 1 }, (_, i) => layout.pos.get(e.from)!.layer + 1 + i))
      }
    }
  })

  it('never pass through a card in the columns they skip', () => {
    let points = 0
    for (const [name, layout] of routed) {
      for (const [key, route] of layout.routes) {
        for (const p of route) {
          points++
          // The link runs along the middle of where a card would be.
          const line = p.y * ROW + CARD_H / 2
          for (const id of layout.layers[p.layer]) {
            const top = layout.pos.get(id)!.y * ROW
            const clear = line < top - 4 || line > top + CARD_H + 4
            expect(clear, `${name}: ${key} crosses ${id} in column ${p.layer}`).toBe(true)
          }
        }
      }
    }
    expect(points).toBeGreaterThan(0)
  })

  it('leaves sit outside the lines that go on (top or bottom of their tree’s column)', () => {
    for (const [name, layout] of layouts)
      for (const tree of layout.trees) {
        const inTree = new Set(tree)
        layout.layers.forEach((col, l) => {
          // Rows in this column that a line goes on from: cards with children, and passing links.
          const through = col.filter((id) => inTree.has(id) && layout.children.get(id)!.length).map((id) => layout.pos.get(id)!.y)
          for (const [key, route] of layout.routes) if (inTree.has(key.split('->')[0])) for (const p of route) if (p.layer === l) through.push(p.y)
          if (!through.length) return
          const [lo, hi] = [Math.min(...through), Math.max(...through)]
          for (const id of col) {
            if (!inTree.has(id) || layout.children.get(id)!.length) continue
            const y = layout.pos.get(id)!.y
            expect(y < lo || y > hi, `${name}: leaf ${id} sits between lines in column ${l}`).toBe(true)
          }
        })
      }
  })

  it('cards still never overlap', () => {
    for (const [, layout] of [...layoutsFor(1), ...routed])
      for (const col of layout.layers) {
        const ys = col.map((id) => layout.pos.get(id)!.y).sort((a, b) => a - b)
        for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(1 - 1e-9)
      }
  })

  it('v1 draws links straight (no routes), and v2 keeps v1’s card order (cards only pushed down)', () => {
    const v1 = layoutsFor(1)
    const v2 = layoutsFor(2)
    v1.forEach(([, a], i) => {
      expect(a.routes.size).toBe(0)
      const b = v2[i][1]
      for (const [id, p] of a.pos) {
        const q = b.pos.get(id)!
        expect([q.layer, q.index]).toEqual([p.layer, p.index])
        // Only pushed down, when a gap needs more room for its links than v1 left.
        expect(q.y).toBeGreaterThanOrEqual(p.y - 1e-9)
      }
    })
  })

  it('v4: a note whose nearest link skips columns gets a straight shot, tucked in with no gaps', () => {
    const flow = computeLayout(graph, all, 'flow', 4)
    const y = (id: string) => flow.pos.get(id)!.y
    // Pick the best 6 photos only links to Edit dating profile photos, two columns on.
    const route = flow.routes.get('ps-pick-photos->ps-dating-photos')!
    for (const p of route) expect(p.y).toBeCloseTo(y('ps-pick-photos'), 5)
    expect(y('ps-dating-photos')).toBeCloseTo(y('ps-pick-photos'), 5)
    // It sits right under Learn layer masks, and the column has no empty rows.
    const col = flow.layers[0].filter((id) => id.startsWith('ps-')).sort((a, b) => y(a) - y(b))
    expect(col.indexOf('ps-pick-photos')).toBe(col.indexOf('ps-layer-masks') + 1)
    for (let i = 1; i < col.length; i++) expect(y(col[i]) - y(col[i - 1])).toBeLessThan(1.25)
    // Notes that also link to the next column keep their row: the roadmap chain stays level.
    const chain = ['treeme-p0', 'treeme-p1', 'treeme-p2', 'treeme-v1'].map(y)
    for (const v of chain) expect(v).toBeCloseTo(chain[0], 5)
  })
})

describe('v3.1 compact', () => {
  const jp = new Set([...open].filter((id) => id.startsWith('jp-')))
  it('keeps a leaf by the note it links to (Japan tree, goal: the driving permit next to Move to Japan)', () => {
    const v3 = computeLayout(graph, jp, 'goal', 3)
    const c = computeLayout(graph, jp, 'goal', 3.1)
    const gap = (l: Layout) => Math.abs(l.pos.get('jp-driving')!.y - l.pos.get('jp-move')!.y)
    expect(gap(v3)).toBeGreaterThan(5)
    expect(gap(c)).toBeLessThan(2)
  })
  it('is never taller than v3', () => {
    const height = (l: Layout) => Math.max(...[...l.pos.values()].map((p) => p.y)) + 1
    for (const vis of [all, open, jp])
      for (const d of ['flow', 'goal'] as Direction[]) expect(height(computeLayout(graph, vis, d, 3.1))).toBeLessThanOrEqual(height(computeLayout(graph, vis, d, 3)) + 1e-9)
  })
})
