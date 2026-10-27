import { CARD_H, CARD_W } from './arrange'

type Point = { x: number; y: number }
import type { Layout } from './layout'
import type { Graph } from './graph'
import type { Direction, NoteId } from './types'

export type Motion =
  /** h: one column left (the note you came from, else a parent there, else the nearest note). */
  | 'left'
  /** l: one column right (the child you last left, else the topmost child there, else the nearest note). */
  | 'right'
  /** j / k: through the whole column, across trees. */
  | 'down'
  | 'up'
  /** J / K: among the notes that share the cursor's parent. */
  | 'siblingDown'
  | 'siblingUp'
  /** gg / G: top / bottom of the column (with a count: the count-th note). */
  | 'first'
  | 'last'
  /** } / {: root of the next / previous tree. */
  | 'nextTree'
  | 'prevTree'
  /** ] / [: next / previous leaf (no children) clockwise around the cursor's tree (see leafRing). */
  | 'nextLeaf'
  | 'prevLeaf'
  /** H / L: the leftmost / rightmost column of the cursor's tree, nearest in height. */
  | 'treeStart'
  | 'treeEnd'

export interface NavState {
  cursor: NoteId | null
  /** Notes walked through with `l`, so `h` retraces them. Last entry is the cursor's parent. */
  trail: NoteId[]
  /** parent → child last left with `h`, so `l` returns there. */
  memory: Record<NoteId, NoteId>
}

export const emptyNav = (): NavState => ({ cursor: null, trail: [], memory: {} })

const layerOf = (layout: Layout, id: NoteId) => layout.pos.get(id)!.layer
const treeOf = (layout: Layout, id: NoteId) => layout.trees.findIndex((t) => t.includes(id))

/** The note in `layer` closest in height to `from`, preferring its own tree. */
function nearestIn(layout: Layout, layer: number, from: NoteId): NoteId | undefined {
  const col = layout.layers[layer]
  if (!col?.length) return undefined
  const y = layout.pos.get(from)!.y
  const tree = treeOf(layout, from)
  const own = col.filter((id) => treeOf(layout, id) === tree)
  const pool = own.length ? own : col
  return pool.reduce((best, id) =>
    Math.abs(layout.pos.get(id)!.y - y) < Math.abs(layout.pos.get(best)!.y - y) ? id : best,
  )
}

/** Trail only stays valid while its last entry is a visible nav parent of the cursor. */
function validTrail(layout: Layout, cursor: NoteId, trail: NoteId[]): NoteId[] {
  const top = trail[trail.length - 1]
  if (top === undefined || !layout.parents.get(cursor)?.includes(top)) return []
  return trail.filter((id) => layout.pos.has(id))
}

/** The list J/K move through: children of the parent we came from, else of the topmost parent, else the roots. */
export function siblingsOf(layout: Layout, cursor: NoteId, trail: NoteId[]): NoteId[] {
  const parent = trail[trail.length - 1] ?? layout.parents.get(cursor)?.[0]
  return parent ? layout.children.get(parent)! : layout.layers[0] ?? []
}

/** The next column with notes in it, going `dir` from `layer` (-1 if none). Columns emptied by hidden notes are skipped. */
function nextColumn(layout: Layout, layer: number, dir: 1 | -1): number {
  for (let l = layer + dir; l >= 0 && l < layout.layers.length; l += dir) if (layout.layers[l]?.length) return l
  return -1
}

/**
 * If the cursor's tree has nothing in `layer` (a just-completed note left a
 * hole) but the cursor links past it, the column of the nearest linked note.
 */
function acrossHole(layout: Layout, cursor: NoteId, layer: number, links: Map<NoteId, NoteId[]>, pick: (...n: number[]) => number) {
  const linked = links.get(cursor)!
  if (layer < 0 || !linked.length) return layer
  const tree = treeOf(layout, cursor)
  if (layout.layers[layer].some((id) => treeOf(layout, id) === tree)) return layer
  return pick(...linked.map((id) => layerOf(layout, id)))
}

const clamp = (i: number, n: number) => Math.max(0, Math.min(n - 1, i))

export function navigate(layout: Layout, state: NavState, motion: Motion, count?: number): NavState {
  // No (visible) cursor yet: any motion lands on the first root.
  if (!state.cursor || !layout.pos.has(state.cursor)) {
    const first = layout.layers[0]?.[0] ?? null
    return { ...state, cursor: first, trail: [] }
  }

  const n = Math.max(1, count ?? 1)
  let cursor = state.cursor
  let trail = validTrail(layout, cursor, state.trail)
  const memory = { ...state.memory }

  const step = (fn: () => boolean) => {
    for (let i = 0; i < n; i++) if (!fn()) break
  }

  switch (motion) {
    case 'left':
      step(() => {
        const layer = acrossHole(layout, cursor, nextColumn(layout, layerOf(layout, cursor), -1), layout.parents, Math.max)
        if (layer < 0) return false
        const fromTrail = trail[trail.length - 1]
        const parents = layout.parents.get(cursor)!.filter((p) => layerOf(layout, p) === layer)
        const next =
          fromTrail !== undefined && layerOf(layout, fromTrail) === layer ? fromTrail : parents[0] ?? nearestIn(layout, layer, cursor)
        if (!next) return false
        if (layout.children.get(next)!.includes(cursor)) memory[next] = cursor
        trail = next === fromTrail ? trail.slice(0, -1) : []
        cursor = next
        return true
      })
      break

    case 'right':
      step(() => {
        const layer = acrossHole(layout, cursor, nextColumn(layout, layerOf(layout, cursor), 1), layout.children, Math.min)
        if (layer < 0) return false
        const children = layout.children.get(cursor)!.filter((c) => layerOf(layout, c) === layer)
        const remembered = memory[cursor]
        const next = remembered && children.includes(remembered) ? remembered : children[0] ?? nearestIn(layout, layer, cursor)
        if (!next) return false
        trail = children.includes(next) ? [...trail, cursor] : []
        cursor = next
        return true
      })
      break

    case 'down':
    case 'up': {
      const col = layout.layers[layerOf(layout, cursor)]
      const i = col.indexOf(cursor)
      cursor = col[clamp(i + (motion === 'down' ? n : -n), col.length)]
      trail = validTrail(layout, cursor, trail)
      break
    }

    case 'siblingDown':
    case 'siblingUp': {
      const sibs = siblingsOf(layout, cursor, trail)
      const i = sibs.indexOf(cursor)
      cursor = sibs[clamp(i + (motion === 'siblingDown' ? n : -n), sibs.length)]
      break
    }

    case 'first':
    case 'last': {
      const col = layout.layers[layerOf(layout, cursor)]
      cursor = count ? col[clamp(count - 1, col.length)] : motion === 'first' ? col[0] : col[col.length - 1]
      trail = validTrail(layout, cursor, trail)
      break
    }

    case 'nextLeaf':
    case 'prevLeaf': {
      // Without the store's memory of a cycle, being on a leaf counts as a ] cycle.
      const onLeaf = !layout.children.get(cursor)!.length
      cursor = stepLeaves(layout, cursor, motion === 'nextLeaf' ? 1 : -1, n, onLeaf ? 1 : null)?.at ?? cursor
      trail = []
      break
    }

    case 'treeStart':
    case 'treeEnd': {
      const tree = layout.trees.find((t) => t.includes(cursor)) ?? []
      const layers = tree.map((id) => layerOf(layout, id))
      const layer = motion === 'treeStart' ? Math.min(...layers) : Math.max(...layers)
      cursor = nearestIn(layout, layer, cursor) ?? cursor
      trail = []
      break
    }

    case 'nextTree':
    case 'prevTree': {
      const t = layout.trees.findIndex((tree) => tree.includes(cursor))
      const target = layout.trees[clamp(t + (motion === 'nextTree' ? n : -n), layout.trees.length)]
      cursor = topRoot(layout, target)
      trail = []
      break
    }
  }

  return { cursor, trail, memory }
}


/** The topmost note in a tree's first column. */
function topRoot(layout: Layout, tree: NoteId[]): NoteId {
  let best = tree[0]
  for (const id of tree) {
    const p = layout.pos.get(id)!
    const b = layout.pos.get(best)!
    if (p.layer < b.layer || (p.layer === b.layer && p.y < b.y)) best = id
  }
  return best
}

/** j/k/gg/G over a flat list (search results, tag rows). Other motions leave the cursor alone. */
export function listMove<T>(items: T[], cursor: T | null, motion: Motion, count?: number): T | null {
  if (!items.length) return cursor
  const i = cursor === null ? -1 : items.indexOf(cursor)
  if (i < 0) return items[0]
  const n = Math.max(1, count ?? 1)
  switch (motion) {
    case 'down':
      return items[clamp(i + n, items.length)]
    case 'up':
      return items[clamp(i - n, items.length)]
    case 'first':
    case 'last':
      return count ? items[clamp(count - 1, items.length)] : motion === 'first' ? items[0] : items[items.length - 1]
    default:
      return cursor
  }
}

/** The layout cut down to one tree, so motions can't leave it. */
function treeOnly(layout: Layout, tree: NoteId[]): Layout {
  const inTree = new Set(tree)
  return { ...layout, layers: layout.layers.map((col) => col.filter((id) => inTree.has(id))), trees: [tree] }
}

type Dir = 'down' | 'up' | 'left' | 'right'

/**
 * The closest card in direction `dir` on screen, outside `skip` (and never
 * `from` itself), favouring cards that line up with the cursor over ones off
 * to the side.
 */
function onScreen(layout: Layout, posOf: (id: NoteId) => Point, from: NoteId, skip: NoteId[], dir: Dir): NoteId | undefined {
  const inTree = new Set([...skip, from])
  const p = posOf(from)
  let best: NoteId | undefined
  let bestScore = Infinity
  for (const id of layout.pos.keys()) {
    if (inTree.has(id)) continue
    const q = posOf(id)
    const dx = q.x - p.x
    const dy = q.y - p.y
    const [along, side, min] =
      dir === 'down' ? [dy, dx, CARD_H / 2] : dir === 'up' ? [-dy, dx, CARD_H / 2] : dir === 'right' ? [dx, dy, CARD_W / 2] : [-dx, dy, CARD_W / 2]
    if (along < min) continue
    const score = along + 2 * Math.abs(side)
    if (score < bestScore) [best, bestScore] = [id, score]
  }
  return best
}

export interface VisualNav {
  /** Where each card really is on screen (top-left), drags included. */
  posOf: (id: NoteId) => Point
  /** Trees in the order `}` / `{` walk. */
  order: NoteId[][]
  /** h/j/k/l go to the nearest card that way on screen even inside a tree, and gg / G to the top / bottom of the on-screen column. */
  everywhere?: boolean
}

/**
 * Navigation by what's on screen (always with zs, or everywhere when the user
 * picks it): inside a tree every motion works as usual but stays in the tree;
 * stepping off a tree's edge with h/j/k/l goes to the nearest card that way on
 * screen, and } / { walk `order`. With `everywhere`, h/j/k/l always go to the
 * nearest card that way on screen, inside a tree too.
 */
export function navigateVisual(layout: Layout, state: NavState, motion: Motion, count: number | undefined, screen: VisualNav): NavState {
  if (!state.cursor || !layout.pos.has(state.cursor)) return navigate(layout, state, motion, count)
  const n = Math.max(1, count ?? 1)
  const treeIndex = (id: NoteId) => treeOf(layout, id)

  if (motion === 'nextTree' || motion === 'prevTree') {
    const order = screen.order.map((t) => t.filter((id) => layout.pos.has(id))).filter((t) => t.length)
    const at = order.findIndex((t) => t.includes(state.cursor!))
    const target = order[clamp(at + (motion === 'nextTree' ? n : -n), order.length)]
    return target ? { ...state, cursor: topRoot(layout, target), trail: [] } : state
  }

  // gg / G: the top / bottom of the column of cards lined up with the cursor on screen, across every tree.
  if (screen.everywhere && (motion === 'first' || motion === 'last')) {
    const p = screen.posOf(state.cursor)
    const col = [...layout.pos.keys()]
      .filter((id) => Math.abs(screen.posOf(id).x - p.x) < CARD_W / 2)
      .sort((a, b) => screen.posOf(a).y - screen.posOf(b).y)
    const cursor = count ? col[clamp(count - 1, col.length)] : motion === 'first' ? col[0] : col[col.length - 1]
    return { ...state, cursor, trail: [] }
  }

  const sub = (id: NoteId) => treeOnly(layout, layout.trees[treeIndex(id)])
  if (motion !== 'down' && motion !== 'up' && motion !== 'left' && motion !== 'right') return navigate(sub(state.cursor), state, motion, count)

  let st = state
  for (let i = 0; i < n; i++) {
    const cursor = st.cursor!
    if (screen.everywhere) {
      const next = onScreen(layout, screen.posOf, cursor, [], motion)
      if (!next) break
      st = { ...st, cursor: next, trail: [] }
      continue
    }
    const own = sub(cursor)
    const layer = layerOf(layout, cursor)
    const col = own.layers[layer]
    const inside =
      motion === 'down' ? col.indexOf(cursor) < col.length - 1
      : motion === 'up' ? col.indexOf(cursor) > 0
      : nextColumn(own, layer, motion === 'right' ? 1 : -1) >= 0
    if (inside) {
      st = navigate(own, st, motion)
      continue
    }
    const next = onScreen(layout, screen.posOf, cursor, own.trees[0], motion)
    if (!next) break
    st = { ...st, cursor: next, trail: [] }
  }
  return st
}

/**
 * `{` / `}`: every card linked to `hub`, in a ring around it, clockwise: the
 * ones to its right top to bottom, then the ones to its left bottom to top.
 */
export function linkRing(layout: Layout, hub: NoteId): NoteId[] {
  const at = layout.pos.get(hub)
  if (!at) return []
  const linked = new Set<NoteId>()
  for (const e of layout.edges) {
    if (e.from === hub && e.to !== hub) linked.add(e.to)
    if (e.to === hub && e.from !== hub) linked.add(e.from)
  }
  const byY = (a: NoteId, b: NoteId) => layout.pos.get(a)!.y - layout.pos.get(b)!.y
  const shown = [...linked].filter((id) => layout.pos.has(id))
  const right = shown.filter((id) => layout.pos.get(id)!.layer > at.layer).sort(byY)
  const left = shown.filter((id) => layout.pos.get(id)!.layer <= at.layer).sort(byY)
  return [...right, ...left.reverse()]
}

/**
 * `steps` on from `at` around the ring `[hub, ...linkRing]` (backward if
 * negative), wrapping. The hub is part of it, so `}` from the hub goes to the
 * top right, `{` to the top left, and going all the way round comes back to
 * the hub. Null if nothing is linked.
 */
export function stepRing(hub: NoteId, ring: NoteId[], at: NoteId, steps: number): NoteId | null {
  if (!ring.length) return null
  const all = [hub, ...ring]
  const i = Math.max(0, all.indexOf(at))
  return all[(((i + steps) % all.length) + all.length) % all.length]
}

type RingKey = [number, number, number]
const cmpKey = (a: RingKey, b: RingKey) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/**
 * ] / [: the leaves (no children) of the cursor's tree in a clockwise ring
 * around it: the top leaves column by column left to right (each column top
 * to bottom), then the right edge top to bottom, then the bottom leaves
 * column by column right to left (each column bottom to top), and round.
 * A leaf is a top leaf when nothing that goes on (a card with children, or a
 * link passing through) sits above it in its column, else a bottom leaf. A
 * column of nothing but leaves is the right edge when it's the last one;
 * elsewhere (only without passing links, v1) it splits at the tree's middle.
 */
export function leafRing(
  layout: Layout,
  cursor: NoteId,
  /** Cards that count as leaves although they have links on (softLeaves). */
  extra: Set<NoteId> = new Set(),
): { ring: NoteId[]; key: (id: NoteId) => RingKey; half: (id: NoteId) => 'top' | 'right' | 'bottom' } {
  const isLeaf = (id: NoteId) => !layout.children.get(id)!.length || extra.has(id)
  const tree = layout.trees.find((t) => t.includes(cursor)) ?? []
  const inTree = new Set(tree)
  const ys = tree.map((id) => layout.pos.get(id)!.y)
  const mid = (Math.min(...ys) + Math.max(...ys)) / 2
  const last = Math.max(...tree.map((id) => layout.pos.get(id)!.layer))
  // Per column, the highest row of something that goes on.
  const firstThrough = new Map<number, number>()
  const through = (layer: number, y: number) => firstThrough.set(layer, Math.min(firstThrough.get(layer) ?? Infinity, y))
  for (const id of tree) if (!isLeaf(id)) through(layout.pos.get(id)!.layer, layout.pos.get(id)!.y)
  for (const [k, route] of layout.routes) {
    const from = k.slice(0, k.indexOf('->'))
    if (inTree.has(from) && !isLeaf(from)) for (const p of route) through(p.layer, p.y)
  }
  const half = (id: NoteId) => {
    const p = layout.pos.get(id)!
    const top = firstThrough.get(p.layer)
    if (top === undefined) return p.layer === last ? 'right' : p.y <= mid ? 'top' : 'bottom'
    return p.y < top ? 'top' : 'bottom'
  }
  const key = (id: NoteId): RingKey => {
    const p = layout.pos.get(id)!
    const h = half(id)
    return h === 'top' ? [0, p.layer, p.y] : h === 'right' ? [1, 0, p.y] : [2, -p.layer, -p.y]
  }
  const ring = tree.filter(isLeaf).sort((a, b) => cmpKey(key(a), key(b)))
  return { ring, key, half }
}

/**
 * ] / [ (`key` 1 / -1, pressed `count` times). Starting out, ] goes to the
 * topmost leaf directly above the cursor, else in the nearest column to the
 * right with leaves above it; [ to the bottommost leaf directly below, else in
 * the nearest column to the left with leaves below. With none of those, the
 * next leaf clockwise after the cursor's own place on the ring. From there
 * either key goes on clockwise (] heads right along the top, [ left along the
 * bottom), so the key that started a cycle steps forward and the other one
 * steps back. Mid-cycle, `cycle` is the key that started it.
 */
export function stepLeaves(
  layout: Layout,
  cursor: NoteId,
  key: 1 | -1,
  count: number,
  cycle: 1 | -1 | null,
  extra?: Set<NoteId>,
): { at: NoteId; cycle: 1 | -1 } | null {
  const { ring, key: ringKey, half } = leafRing(layout, cursor, extra)
  if (!ring.length || count < 1) return null
  const wrap = (i: number) => ring[((i % ring.length) + ring.length) % ring.length]
  const i = cycle ? ring.indexOf(cursor) : -1
  if (cycle && i >= 0) return { at: wrap(i + (key === cycle ? count : -count)), cycle }

  const at = layout.pos.get(cursor)!
  const up = key > 0
  const fits = ring.filter((id) => {
    const p = layout.pos.get(id)!
    return up ? half(id) !== 'bottom' && p.layer >= at.layer && p.y < at.y : half(id) !== 'top' && p.layer <= at.layer && p.y > at.y
  })
  let start: number
  if (fits.length) {
    // Nearest column that way, then its top- / bottommost leaf.
    const pick = fits.reduce((best, id) => {
      const p = layout.pos.get(id)!
      const b = layout.pos.get(best)!
      const nearer = up ? p.layer < b.layer : p.layer > b.layer
      return nearer || (p.layer === b.layer && (up ? p.y < b.y : p.y > b.y)) ? id : best
    })
    start = ring.indexOf(pick)
  } else {
    const k = ringKey(cursor)
    start = Math.max(0, ring.findIndex((id) => id !== cursor && cmpKey(ringKey(id), k) > 0))
  }
  return { at: wrap(start + count - 1), cycle: key }
}

/**
 * Cards whose links on are all dashed and only pass through completed
 * (hidden) notes: nothing left before them, so they count as leaves too
 * (Settings → Leaves). E.g. Pass JLPT N4, whose only dependency, N5, is done:
 * its dashed link to Learn 300 kanji runs through N5.
 */
export function softLeaves(graph: Graph, layout: Layout, visible: Set<NoteId>, direction: Direction): Set<NoteId> {
  const forward = direction === 'flow' ? graph.dependents : graph.deps
  const kinds = new Map<NoteId, Set<string>>()
  for (const e of layout.edges) if (e.kind !== 'back') (kinds.get(e.from) ?? kinds.set(e.from, new Set()).get(e.from)!).add(e.kind)
  const out = new Set<NoteId>()
  for (const id of layout.pos.keys()) {
    const k = kinds.get(id)
    if (!layout.children.get(id)!.length || !k || k.has('direct')) continue
    // Every hidden note the dashed links pass through has to be done.
    const seen = new Set<NoteId>()
    const stack = [...forward.get(id)!].filter((n) => n !== id && !visible.has(n))
    let done = true
    while (stack.length && done) {
      const h = stack.pop()!
      if (seen.has(h)) continue
      seen.add(h)
      if (graph.notes.get(h)?.status !== 'done') done = false
      for (const n of forward.get(h) ?? []) if (n !== id && !visible.has(n)) stack.push(n)
    }
    if (done) out.add(id)
  }
  return out
}

/**
 * The nearest point from `from` the way `dir` points (screen coordinates, y
 * down), preferring ones within 60° of straight that way. For the graph view.
 */
export function nearestThatWay(points: Map<NoteId, Point>, from: NoteId, dir: 'left' | 'right' | 'up' | 'down'): NoteId | null {
  const p = points.get(from)
  if (!p) return null
  let best: NoteId | null = null
  let bestScore = Infinity
  for (const [id, q] of points) {
    if (id === from) continue
    const dx = q.x - p.x
    const dy = q.y - p.y
    const [along, side] = dir === 'down' ? [dy, dx] : dir === 'up' ? [-dy, dx] : dir === 'right' ? [dx, dy] : [-dx, dy]
    if (along <= 0) continue
    // Off to the side counts double; past 60° from straight, much more.
    const score = Math.hypot(along, side) + Math.abs(side) + (Math.abs(side) > along * Math.sqrt(3) ? 1e6 : 0)
    if (score < bestScore) [best, bestScore] = [id, score]
  }
  return best
}
