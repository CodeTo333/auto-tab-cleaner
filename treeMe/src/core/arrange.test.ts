import { describe, expect, it } from 'vitest'
import { seedNotes } from '../data/seed'
import { surround, surroundLayout, surroundPos, type Box } from './arrange'
import { buildGraph } from './graph'
import { computeLayout } from './layout'
import { CARD_H, CARD_W } from './arrange'

const overlap = (a: Box & { x: number; y: number }, b: Box & { x: number; y: number }, gap: number) =>
  a.x < b.x + b.w + gap - 1e-6 && b.x < a.x + a.w + gap - 1e-6 && a.y < b.y + b.h + gap - 1e-6 && b.y < a.y + a.h + gap - 1e-6

describe('surround', () => {
  const boxes: Box[] = [
    { w: 900, h: 300 },
    { w: 400, h: 200 },
    { w: 1200, h: 500 },
    { w: 300, h: 120 },
    { w: 300, h: 120 },
    { w: 600, h: 260 },
    { w: 250, h: 120 },
    { w: 800, h: 400 },
  ]
  const gap = 50
  const { at, order } = surround(boxes, 2, gap)
  const placed = boxes.map((b, i) => ({ ...b, ...at[i] }))

  it('keeps the center box at the origin', () => {
    expect(at[2]).toEqual({ x: 0, y: 0 })
  })

  it('never overlaps two boxes (keeping the gap)', () => {
    for (let i = 0; i < placed.length; i++)
      for (let j = i + 1; j < placed.length; j++) expect(overlap(placed[i], placed[j], gap), `${i} vs ${j}`).toBe(false)
  })

  it('puts boxes on more than one side of the center', () => {
    const c = placed[2]
    const sides = new Set(
      placed
        .filter((_, i) => i !== 2)
        .map((p) => (p.x >= c.x + c.w ? 'right' : p.x + p.w <= c.x ? 'left' : p.y >= c.y + c.h ? 'bottom' : 'top')),
    )
    expect(sides.size).toBeGreaterThanOrEqual(3)
  })

  it('places the center first, then every other box once', () => {
    expect(order[0]).toBe(2)
    expect([...order].sort()).toEqual(boxes.map((_, i) => i))
  })

  it('handles a lone tree', () => {
    expect(surround([{ w: 10, h: 10 }], 0, 5).at).toEqual([{ x: 0, y: 0 }])
  })
})

describe('surroundLayout after showing completed notes', () => {
  const graph = buildGraph(seedNotes)
  const open = computeLayout(graph, new Set(seedNotes.filter((n) => n.status === 'open').map((n) => n.id)), 'flow')
  const all = computeLayout(graph, new Set(seedNotes.map((n) => n.id)), 'flow')
  const before = surroundLayout(open, 'get-job')!
  const prev = new Map([...open.pos.keys()].map((id) => [id, surroundPos(open, before, id)]))
  const after = surroundLayout(all, 'get-job', prev)!
  const at = (id: string) => surroundPos(all, after, id)

  it('never overlaps two cards', () => {
    const ps = [...all.pos.keys()].map(at)
    for (let i = 0; i < ps.length; i++)
      for (let j = i + 1; j < ps.length; j++)
        expect(Math.abs(ps[i].x - ps[j].x) < CARD_W && Math.abs(ps[i].y - ps[j].y) < CARD_H).toBe(false)
  })

  it('leaves trees that still fit where they were', () => {
    const unchanged = all.trees.filter((t) => t.every((id) => prev.has(id)) && open.trees.some((o) => o.length === t.length && o.every((id) => t.includes(id))))
    const stayed = unchanged.filter((t) => t.every((id) => at(id).x === prev.get(id)!.x && at(id).y === prev.get(id)!.y))
    expect(unchanged.length).toBeGreaterThan(0)
    expect(stayed.length).toBeGreaterThan(unchanged.length / 2)
  })
})
