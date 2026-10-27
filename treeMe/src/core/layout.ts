import type { Graph } from './graph'
import type { Direction, NoteId } from './types'

/** Edges always point from parent (left) to child (right) in the view direction. */
export interface LayoutEdge {
  from: NoteId
  to: NoteId
  /**
   * direct: a real dependency link.
   * indirect: connected only through hidden notes.
   * back: closes a loop; left out of layering and navigation.
   */
  kind: 'direct' | 'indirect' | 'back'
}

export interface Layout {
  /** Global columns, each sorted top to bottom across all stacked trees. */
  layers: NoteId[][]
  pos: Map<NoteId, { layer: number; index: number; y: number }>
  edges: LayoutEdge[]
  /** Visible children/parents in the view direction (no back edges), sorted top to bottom. */
  children: Map<NoteId, NoteId[]>
  parents: Map<NoteId, NoteId[]>
  /** Each weakly connected group of visible notes, in display order. */
  trees: NoteId[][]
  /** Total height in rows. */
  height: number
  /**
   * Links that skip columns, keyed `from->to`: one point per column skipped
   * (that column and a row in its gap), so the link is drawn through the gaps
   * between cards instead of through a card.
   */
  routes: Map<string, { layer: number; y: number }[]>
}

/**
 * How trees are drawn (Settings → Tree layout):
 * 1. Original: links drawn straight from card to card, maybe behind a card.
 * 2. Links that skip columns run through the gaps between rows (§5b).
 * 3. As 2, and leaves sit at the top or bottom of their column, outside the lines.
 * 4. As 3, but a note whose nearest link skips columns gets that link as a
 *    straight shot: a row of its own in each column it passes, lined up with
 *    the cards at both ends. Other long links take gaps as in 3.
 */
export type LayoutVersion = 1 | 2 | 3 | 3.1 | 4

const TREE_GAP = 0.6
/**
 * A link passing a card runs half a row from it: in the gap between two rows
 * of cards. Links sharing a gap are this many rows apart (the gap widens).
 */
const CARD_TO_LINK = 0.5
const LINK_TO_LINK = 0.15

/** Placeholder for the point where a long link crosses column `layer`. */
const DUMMY = '\u0000'
const dummyId = (from: NoteId, to: NoteId, layer: number) => `${DUMMY}${from}${DUMMY}${to}${DUMMY}${layer}`
const isDummy = (id: NoteId) => id.startsWith(DUMMY)

/**
 * Lays out the visible notes as left-to-right trees.
 *
 * - flow: roots have no dependencies; children are afters.
 * - goal: roots are notes nothing depends on; children are dependencies.
 *
 * Layer = longest path from a root, so a note sits right of its deepest
 * parent. Each connected group is laid out separately and stacked.
 */
export function computeLayout(graph: Graph, visible: Set<NoteId>, direction: Direction, version: LayoutVersion = 4): Layout {
  const forward = direction === 'flow' ? graph.dependents : graph.deps
  const created = (id: NoteId) => graph.notes.get(id)!.createdAt
  const byCreated = (a: NoteId, b: NoteId) => created(a) - created(b) || (a < b ? -1 : 1)
  const ids = [...visible].sort(byCreated)

  // ── Visible edges, bridging over hidden notes ─────────────────────────
  const out = new Map<NoteId, Map<NoteId, 'direct' | 'indirect'>>()
  const incoming = new Map<NoteId, number>()
  for (const id of ids) {
    out.set(id, new Map())
    incoming.set(id, 0)
  }
  for (const id of ids) {
    const targets = out.get(id)!
    const hidden: NoteId[] = []
    for (const n of forward.get(id)!) {
      if (n === id) continue
      if (visible.has(n)) targets.set(n, 'direct')
      else hidden.push(n)
    }
    const seen = new Set(hidden)
    while (hidden.length) {
      const h = hidden.pop()!
      for (const n of forward.get(h)!) {
        if (n === id || seen.has(n)) continue
        seen.add(n)
        if (visible.has(n)) {
          if (!targets.has(n)) targets.set(n, 'indirect')
        } else hidden.push(n)
      }
    }
    for (const n of targets.keys()) incoming.set(n, incoming.get(n)! + 1)
  }
  const sortedOut = (id: NoteId) => [...out.get(id)!.keys()].sort(byCreated)

  // ── DFS from roots: discovery order + back edges ──────────────────────
  const order = new Map<NoteId, number>()
  const back = new Set<string>()
  const edgeKey = (a: NoteId, b: NoteId) => `${a}\u0000${b}`
  const onStack = new Set<NoteId>()
  const dfs = (start: NoteId) => {
    const stack: { id: NoteId; next: NoteId[]; i: number }[] = []
    const enter = (id: NoteId) => {
      order.set(id, order.size)
      onStack.add(id)
      stack.push({ id, next: sortedOut(id), i: 0 })
    }
    enter(start)
    while (stack.length) {
      const top = stack[stack.length - 1]
      if (top.i >= top.next.length) {
        onStack.delete(top.id)
        stack.pop()
        continue
      }
      const n = top.next[top.i++]
      if (onStack.has(n)) back.add(edgeKey(top.id, n))
      else if (!order.has(n)) enter(n)
    }
  }
  for (const id of ids) if (incoming.get(id) === 0 && !order.has(id)) dfs(id)
  // Whatever is left sits on a loop with no way in.
  for (const id of ids) if (!order.has(id)) dfs(id)

  // ── Acyclic adjacency + longest-path layering ─────────────────────────
  const children = new Map<NoteId, NoteId[]>()
  const parents = new Map<NoteId, NoteId[]>()
  for (const id of ids) {
    children.set(id, [])
    parents.set(id, [])
  }
  const edges: LayoutEdge[] = []
  for (const id of ids) {
    for (const n of sortedOut(id)) {
      if (back.has(edgeKey(id, n))) {
        edges.push({ from: id, to: n, kind: 'back' })
        continue
      }
      edges.push({ from: id, to: n, kind: out.get(id)!.get(n)! })
      children.get(id)!.push(n)
      parents.get(n)!.push(id)
    }
  }

  const layerOf = new Map<NoteId, number>()
  const pending = new Map(ids.map((id) => [id, parents.get(id)!.length]))
  const queue = ids.filter((id) => pending.get(id) === 0)
  for (const id of queue) layerOf.set(id, 0)
  while (queue.length) {
    const id = queue.shift()!
    for (const c of children.get(id)!) {
      layerOf.set(c, Math.max(layerOf.get(c) ?? 0, layerOf.get(id)! + 1))
      pending.set(c, pending.get(c)! - 1)
      if (pending.get(c) === 0) queue.push(c)
    }
  }

  // ── Long links: a chain of placeholders, one per skipped column ───────
  // They join the ordering and spacing like cards, so every column a link
  // passes keeps a gap open for it. Navigation never sees them.
  const routeParents = new Map(ids.map((id) => [id, [...parents.get(id)!]]))
  const routeChildren = new Map(ids.map((id) => [id, [...children.get(id)!]]))
  const chains = new Map<string, NoteId[]>()
  // v4 straightens the long links of notes with nothing in the next column
  // (their nearest link skips columns): those placeholders are placed like
  // cards. Their own maps link a card straight to the far end of every other
  // long link, which v4 routes through the gaps afterwards, as v3 does.
  const skips = (id: NoteId) => {
    const cs = children.get(id)!
    return cs.length > 0 && cs.every((c) => layerOf.get(c)! - layerOf.get(id)! >= 2)
  }
  const straight = new Set<NoteId>()
  const straightParents = new Map(ids.map((id) => [id, [...parents.get(id)!]]))
  const straightChildren = new Map(ids.map((id) => [id, [...children.get(id)!]]))
  for (const e of edges) {
    if (e.kind === 'back' || version < 2) continue
    const a = layerOf.get(e.from)!
    const b = layerOf.get(e.to)!
    if (b - a < 2) continue
    const chain: NoteId[] = []
    for (let l = a + 1; l < b; l++) {
      const d = dummyId(e.from, e.to, l)
      layerOf.set(d, l)
      chain.push(d)
    }
    const swap = (list: NoteId[], from: NoteId, to: NoteId) => list.map((x) => (x === from ? to : x))
    routeChildren.set(e.from, swap(routeChildren.get(e.from)!, e.to, chain[0]))
    routeParents.set(e.to, swap(routeParents.get(e.to)!, e.from, chain[chain.length - 1]))
    chain.forEach((d, i) => {
      routeParents.set(d, [i ? chain[i - 1] : e.from])
      routeChildren.set(d, [i < chain.length - 1 ? chain[i + 1] : e.to])
    })
    chains.set(`${e.from}->${e.to}`, chain)
    if (version === 4 && skips(e.from)) {
      for (const d of chain) straight.add(d)
      straightChildren.set(e.from, swap(straightChildren.get(e.from)!, e.to, chain[0]))
      straightParents.set(e.to, swap(straightParents.get(e.to)!, e.from, chain[chain.length - 1]))
      chain.forEach((d) => {
        straightParents.set(d, routeParents.get(d)!)
        straightChildren.set(d, routeChildren.get(d)!)
      })
    }
  }

  // ── Connected groups ──────────────────────────────────────────────────
  const root = new Map(ids.map((id) => [id, id]))
  const find = (x: NoteId): NoteId => {
    while (root.get(x) !== x) {
      root.set(x, root.get(root.get(x)!)!)
      x = root.get(x)!
    }
    return x
  }
  for (const e of edges) root.set(find(e.from), find(e.to))
  const groups = new Map<NoteId, NoteId[]>()
  for (const id of ids) {
    const r = find(id)
    if (!groups.has(r)) groups.set(r, [])
    groups.get(r)!.push(id)
  }
  const trees = [...groups.values()].sort((a, b) => b.length - a.length || order.get(a[0])! - order.get(b[0])!)

  // ── Order and place each group, then stack them ───────────────────────
  const pos: Layout['pos'] = new Map()
  const layers: NoteId[][] = []
  const dummyY = new Map<NoteId, number>()
  let offset = 0
  for (const tree of trees) {
    const cols: NoteId[][] = []
    const inTree = new Set(tree)
    // A long link's placeholders sit in the column order right after the link's start.
    const members: NoteId[] = []
    for (const id of [...tree].sort((a, b) => order.get(a)! - order.get(b)!)) {
      members.push(id)
      for (const c of routeChildren.get(id)!) if (isDummy(c)) for (let d: NoteId | undefined = c; d && isDummy(d); d = routeChildren.get(d)![0]) members.push(d)
    }
    for (const id of members) {
      if (!isDummy(id) && !inTree.has(id)) continue
      const l = layerOf.get(id)!
      ;(cols[l] ??= []).push(id)
    }
    // v3: order with the placeholders (fewer crossings) and keep leaves
    // outside the links; each link then takes the gap its place in the order
    // points to. v1/v2: order the cards alone; v2's links take the nearest gap.
    // Either way cards are placed as if the placeholders weren't there.
    // v4: as v3, but the long links of notes with nothing in the next column
    // are placed like cards (a row each), lined up with both ends, so they run
    // straight; the other long links still take gaps.
    // v3.1: as v3, but cards are placed compactly: each moves up or down
    // toward everything it links to and columns pack tight, so a leaf sits
    // right by its parent instead of where the first pass left it.
    let cards: NoteId[][]
    if (version >= 3) {
      orderColumns(cols, routeParents, routeChildren)
      if (version === 4) untangle(cols, routeParents, routeChildren)
      leavesOutside(cols, children)
      cards = cols.map((col) => col.filter((id) => !isDummy(id)))
    } else {
      cards = cols.map((col) => col.filter((id) => !isDummy(id)))
      orderColumns(cards, parents, children)
    }
    let y: Map<NoteId, number>
    if (version === 4) {
      const placed = cols.map((col) => col.filter((id) => !isDummy(id) || straight.has(id)))
      y = placeStraight(placed, straightParents, straightChildren)
      const rest = cols.map((col) => col.filter((id) => isDummy(id) && !straight.has(id)))
      routeThroughGaps(rest, placed, y, routeParents, true)
    } else {
      y = version === 3.1 ? placeStraight(cards, parents, children) : placeColumns(cards, parents, children)
      routeThroughGaps(cols, cards, y, routeParents, version === 2)
    }

    let height = 0
    cols.forEach((col, l) => {
      col.sort((a, b) => y.get(a)! - y.get(b)!)
      for (const id of col) {
        const yy = offset + y.get(id)!
        if (isDummy(id)) {
          dummyY.set(id, yy)
          continue
        }
        height = Math.max(height, y.get(id)! + 1)
        ;(layers[l] ??= []).push(id)
        pos.set(id, { layer: l, index: layers[l].length - 1, y: yy })
      }
    })
    offset += height + TREE_GAP
  }
  const routes: Layout['routes'] = new Map()
  for (const [key, chain] of chains) routes.set(key, chain.map((d) => ({ layer: layerOf.get(d)!, y: dummyY.get(d)! })))

  const byY = (a: NoteId, b: NoteId) => pos.get(a)!.y - pos.get(b)!.y
  for (const list of children.values()) list.sort(byY)
  for (const list of parents.values()) list.sort(byY)

  return { layers, pos, edges, children, parents, trees, height: Math.max(0, offset - TREE_GAP), routes }
}

/** Barycenter sweeps to reduce edge crossings. Mutates `cols`. */
function orderColumns(cols: NoteId[][], parents: Map<NoteId, NoteId[]>, children: Map<NoteId, NoteId[]>) {
  const index = new Map<NoteId, number>()
  const reindex = () => cols.forEach((col) => col.forEach((id, i) => index.set(id, i)))
  const sortBy = (col: NoteId[], neighbors: Map<NoteId, NoteId[]>) => {
    const key = new Map<NoteId, number>()
    for (const id of col) {
      const ns = neighbors.get(id)!.filter((n) => index.has(n))
      key.set(id, ns.length ? ns.reduce((s, n) => s + index.get(n)!, 0) / ns.length : index.get(id)!)
    }
    col.sort((a, b) => key.get(a)! - key.get(b)! || index.get(a)! - index.get(b)!)
    col.forEach((id, i) => index.set(id, i))
  }

  reindex()
  for (let sweep = 0; sweep < 3; sweep++) {
    for (let l = 1; l < cols.length; l++) sortBy(cols[l], parents)
    if (sweep < 2) for (let l = cols.length - 2; l >= 0; l--) sortBy(cols[l], children)
  }
}

/**
 * Leaves (cards with nothing to their right) never sit between lines that go
 * on: in each column the cards with children and the passing links stay
 * together in the middle, and each leaf moves to the top or bottom of the
 * column, whichever side of them it was nearer. Mutates `cols`.
 */
function leavesOutside(cols: NoteId[][], children: Map<NoteId, NoteId[]>) {
  cols.forEach((col, l) => {
    const through = col.filter((id) => isDummy(id) || children.get(id)!.length > 0)
    if (!through.length || through.length === col.length) return
    const top: NoteId[] = []
    const bottom: NoteId[] = []
    let before = 0
    for (const id of col) {
      if (isDummy(id) || children.get(id)!.length > 0) before++
      else (before <= through.length / 2 ? top : bottom).push(id)
    }
    cols[l] = [...top, ...through, ...bottom]
  })
}

/**
 * After the barycenter sweeps: tries every card at every spot in its column,
 * with the placeholders of the links it starts or ends moved along to their
 * best spots in the next / previous column, and keeps a move when it means
 * fewer crossings. (Moving a card and its link together is what lets a long
 * link find its own clear row; swapping one thing at a time can't.) Needs
 * links between neighbouring columns only (the placeholder chains). Skipped
 * for big trees, where it would be slow. Mutates `cols`.
 */
function untangle(cols: NoteId[][], parents: Map<NoteId, NoteId[]>, children: Map<NoteId, NoteId[]>) {
  if (cols.reduce((n, col) => n + col.length, 0) > 120) return
  // Each item's column and spot in it, kept up to date as items move.
  const layer = new Map<NoteId, number>()
  const spot = new Map<NoteId, number>()
  const reindex = (l: number) => cols[l]?.forEach((id, i) => (layer.set(id, l), spot.set(id, i)))
  cols.forEach((_, l) => reindex(l))
  /** Crossings between column l and l + 1. */
  const between = (l: number) => {
    if (l < 0 || l + 1 >= cols.length) return 0
    const links: [number, number][] = []
    cols[l].forEach((id, i) => {
      for (const c of children.get(id)!) if (layer.get(c) === l + 1) links.push([i, spot.get(c)!])
    })
    let n = 0
    for (let a = 0; a < links.length; a++)
      for (let b = a + 1; b < links.length; b++) if ((links[a][0] - links[b][0]) * (links[a][1] - links[b][1]) < 0) n++
    return n
  }
  const near = (l: number) => between(l - 2) + between(l - 1) + between(l) + between(l + 1)
  const move = (l: number, id: NoteId, to: number) => {
    const col = cols[l].filter((x) => x !== id)
    col.splice(to, 0, id)
    cols[l] = col
    reindex(l)
  }
  /** Crossings between u's links and v's (both in column l) when u sits above v. */
  const pair = (l: number, u: NoteId, v: NoteId) => {
    let n = 0
    for (const [links, side] of [[children, l + 1], [parents, l - 1]] as const)
      for (const a of links.get(u)!)
        if (layer.get(a) === side) for (const b of links.get(v)!) if (layer.get(b) === side && spot.get(a)! > spot.get(b)!) n++
    return n
  }
  /**
   * Puts `id` at the spot in column l with the fewest crossings near it. Only
   * its own links change, so slide it down the column one neighbour at a time
   * and keep a running count.
   */
  const settle = (l: number, id: NoteId) => {
    const rest = cols[l].filter((x) => x !== id)
    const from = cols[l].indexOf(id)
    let c = rest.reduce((n, y) => n + pair(l, id, y), 0)
    let best = Infinity
    let bestAt = from
    const counts: number[] = []
    for (let to = 0; to <= rest.length; to++) {
      counts.push(c)
      if (to < rest.length) c += pair(l, rest[to], id) - pair(l, id, rest[to])
    }
    best = counts[from]
    counts.forEach((n, to) => n < best && ([best, bestAt] = [n, to]))
    move(l, id, bestAt)
  }

  for (let round = 0; round < 6; round++) {
    let better = false
    cols.forEach((_, l) => {
      for (const id of [...cols[l]]) {
        // No placeholders to carry along: only its own links change.
        const carried = [...children.get(id)!, ...parents.get(id)!].some((x) => isDummy(x) && Math.abs(layer.get(x)! - l) === 1)
        if (!carried) {
          const was = cols[l].indexOf(id)
          settle(l, id)
          if (cols[l].indexOf(id) !== was) better = true
          continue
        }
        const before = [cols[l - 1], cols[l], cols[l + 1]].map((c) => c && [...c])
        const restore = (saved: (NoteId[] | undefined)[]) =>
          [-1, 0, 1].forEach((d, i) => {
            if (!saved[i]) return
            cols[l + d] = [...saved[i]!]
            reindex(l + d)
          })
        let best = near(l)
        let keep: (NoteId[] | undefined)[] | null = null
        for (let to = 0; to < cols[l].length; to++) {
          move(l, id, to)
          // Its links' placeholders follow to their best spots.
          for (const c of children.get(id)!) if (isDummy(c) && cols[l + 1]?.includes(c)) settle(l + 1, c)
          for (const p of parents.get(id)!) if (isDummy(p) && cols[l - 1]?.includes(p)) settle(l - 1, p)
          const c = near(l)
          if (c < best) [best, keep] = [c, [cols[l - 1], cols[l], cols[l + 1]].map((x) => x && [...x])]
          restore(before)
        }
        if (keep) {
          restore(keep)
          better = true
        }
      }
    })
    if (!better) break
  }
}

/** v4 spacing: a card and a passing link, and two passing links, in rows. */
const STRAIGHT_CARD_TO_LINK = 0.75
const STRAIGHT_LINK_TO_LINK = 0.4
/**
 * How hard links pull in v4: a long link's own pieces on each other, a long
 * link and the card at either end, and an ordinary link (1).
 */
const CHAIN_PULL = 8
const END_PULL = 1

/**
 * v4 vertical positions, placeholders included. Starting from the usual
 * placement, every column in turn moves each item toward the rows of what it
 * links to (both sides), with a long link's pieces pulling hard on each other
 * (CHAIN_PULL) and on the cards at its ends (END_PULL), so the link
 * straightens out and lines up with them without bending the cards' own rows;
 * then the column is packed as close to those wishes as the spacing allows
 * (least squares, so nothing is only ever pushed one way).
 */
function placeStraight(cols: NoteId[][], parents: Map<NoteId, NoteId[]>, children: Map<NoteId, NoteId[]>) {
  const y = placeColumns(cols, parents, children, true)
  const gap = (a: NoteId, b: NoteId) =>
    isDummy(a) && isDummy(b) ? STRAIGHT_LINK_TO_LINK : isDummy(a) || isDummy(b) ? STRAIGHT_CARD_TO_LINK : 1
  const pull = (a: NoteId, b: NoteId) => (isDummy(a) && isDummy(b) ? CHAIN_PULL : isDummy(a) || isDummy(b) ? END_PULL : 1)

  const settle = (col: NoteId[]) => {
    if (!col.length) return
    // Where each item would like to be, and how much it matters.
    const want = col.map((id) => {
      const ns = [...parents.get(id)!, ...children.get(id)!].filter((n) => y.has(n))
      if (!ns.length) return { at: y.get(id)!, weight: 0.1 }
      const w = ns.reduce((sum, n) => sum + pull(id, n), 0)
      return { at: ns.reduce((sum, n) => sum + pull(id, n) * y.get(n)!, 0) / w, weight: w }
    })
    // Pack: y[i + 1] - y[i] >= gap. With offsets, that's z = y - offset never
    // going down, a weighted isotonic fit (pool adjacent violators).
    const offset: number[] = [0]
    for (let i = 1; i < col.length; i++) offset.push(offset[i - 1] + gap(col[i - 1], col[i]))
    const blocks: { w: number; sum: number; n: number }[] = []
    col.forEach((_, i) => {
      blocks.push({ w: want[i].weight, sum: want[i].weight * (want[i].at - offset[i]), n: 1 })
      while (blocks.length > 1) {
        const [a, b] = blocks.slice(-2)
        if (a.sum / a.w <= b.sum / b.w) break
        blocks.splice(-2, 2, { w: a.w + b.w, sum: a.sum + b.sum, n: a.n + b.n })
      }
    })
    let i = 0
    for (const b of blocks) for (let k = 0; k < b.n; k++, i++) y.set(col[i], b.sum / b.w + offset[i])
  }

  for (let round = 0; round < 24; round++) {
    const ls = cols.map((_, l) => l)
    for (const l of round % 2 ? ls.reverse() : ls) settle(cols[l])
  }
  const min = Math.min(...y.values())
  for (const [id, v] of y) y.set(id, v - min)
  return y
}

/**
 * Vertical positions: children start near their parents, parents center on
 * their children. With `straight`, placeholders keep the row their link comes
 * in at (they don't drift toward the card the link goes to), so a long link's
 * chain stays level and the card it starts from lines up with it.
 */
function placeColumns(cols: NoteId[][], parents: Map<NoteId, NoteId[]>, children: Map<NoteId, NoteId[]>, straight = false) {
  const y = new Map<NoteId, number>()
  const mean = (ns: NoteId[]) => ns.reduce((s, n) => s + y.get(n)!, 0) / ns.length
  const pack = (col: NoteId[], desired: (id: NoteId) => number) => {
    let prev = -Infinity
    for (const id of col) {
      const v = Math.max(desired(id), prev + 1)
      y.set(id, v)
      prev = v
    }
  }

  cols[0].forEach((id, i) => y.set(id, i))
  for (let l = 1; l < cols.length; l++) {
    pack(cols[l], (id) => {
      const ps = parents.get(id)!
      return ps.length ? mean(ps) : 0
    })
  }
  for (let l = cols.length - 2; l >= 0; l--) {
    pack(cols[l], (id) => {
      if (straight && isDummy(id)) return y.get(id)!
      const cs = children.get(id)!.filter((c) => y.has(c))
      return cs.length ? Math.max(mean(cs), y.get(id)!) : y.get(id)!
    })
  }

  // Shift so the group starts at row 0.
  const min = Math.min(...y.values())
  for (const [id, v] of y) y.set(id, v - min)
  return y
}

/**
 * Gives each placeholder a row in a gap of its column (above the first card,
 * between two, or below the last): the one its place in the column order
 * points to, or with `nearest` the one nearest where the link comes in. It
 * sits half a row from the cards around it, as near as it fits to where the
 * link comes in. Cards only move when a gap holds more than one
 * link: the cards below shift down by LINK_TO_LINK per extra link.
 */
function routeThroughGaps(cols: NoteId[][], cards: NoteId[][], y: Map<NoteId, number>, routeParents: Map<NoteId, NoteId[]>, nearest: boolean) {
  for (let l = 1; l < cols.length; l++) {
    const col = cards[l]
    // Gap g lies between col[g - 1] and col[g]; its rows for links, as of now.
    const bounds = (g: number) => ({
      lo: g > 0 ? y.get(col[g - 1])! + CARD_TO_LINK : -Infinity,
      hi: g < col.length ? y.get(col[g])! - CARD_TO_LINK : Infinity,
    })
    /** The gap nearest the row a link comes in at. */
    const closest = (want: number) => {
      let best = 0
      let dist = Infinity
      for (let g = 0; g <= col.length; g++) {
        const { lo, hi } = bounds(g)
        const d = want < lo ? lo - want : want > hi ? want - hi : 0
        if (d < dist) [best, dist] = [g, d]
      }
      return best
    }
    // Each link takes the gap where the ordering put it (after the cards
    // before it), or with `nearest`, the gap nearest where it comes in.
    const byGap = new Map<number, { id: NoteId; want: number }[]>()
    let g = 0
    for (const id of cols[l]) {
      if (!isDummy(id)) {
        g++
        continue
      }
      const want = y.get(routeParents.get(id)![0])!
      const at = nearest ? closest(want) : g
      byGap.set(at, [...(byGap.get(at) ?? []), { id, want }])
    }
    for (const g of [...byGap.keys()].sort((a, b) => a - b)) {
      const group = byGap.get(g)!.sort((a, b) => a.want - b.want)
      const span = (group.length - 1) * LINK_TO_LINK
      let { lo, hi } = bounds(g)
      // Too many links for the gap: push the cards below it down.
      if (hi - lo < span) {
        const push = span - (hi - lo)
        for (let i = g; i < col.length; i++) y.set(col[i], y.get(col[i])! + push)
        hi += push
      }
      const mid = group.reduce((sum, link) => sum + link.want, 0) / group.length
      const start = Math.min(Math.max(mid - span / 2, lo), hi - span)
      group.forEach((link, i) => y.set(link.id, start + i * LINK_TO_LINK))
    }
  }
}

/**
 * The tree containing `anchor`, as drawn over `visible` notes, or null if the
 * anchor isn't visible. Connectivity doesn't depend on direction.
 */
export function treeContaining(graph: Graph, visible: Set<NoteId>, anchor: NoteId): Set<NoteId> | null {
  if (!visible.has(anchor)) return null
  const tree = computeLayout(graph, visible, 'flow').trees.find((t) => t.includes(anchor))
  return tree ? new Set(tree) : null
}

/**
 * The layout with `ghosts` taken out but everything else left exactly where it
 * was: just-completed notes vanish without the cards around them moving.
 * Links through a ghost become indirect links around it, and parents/children
 * skip over ghosts so navigation still reaches past the hole.
 */
export function withoutGhosts(layout: Layout, ghosts: Set<NoteId>): Layout {
  if (![...ghosts].some((id) => layout.pos.has(id))) return layout
  const real = (id: NoteId) => !ghosts.has(id)
  /** Neighbours of `id` with ghosts replaced by their own neighbours, recursively. */
  const through = (map: Map<NoteId, NoteId[]>, id: NoteId) => {
    const out: NoteId[] = []
    const seen = new Set<NoteId>()
    const walk = (n: NoteId) => {
      for (const m of map.get(n) ?? []) {
        if (seen.has(m)) continue
        seen.add(m)
        if (real(m)) out.push(m)
        else walk(m)
      }
    }
    walk(id)
    return out
  }

  const layers = layout.layers.map((col) => (col ?? []).filter(real))
  const pos: Layout['pos'] = new Map()
  layers.forEach((col, layer) => col.forEach((id, index) => pos.set(id, { ...layout.pos.get(id)!, layer, index })))
  const byY = (a: NoteId, b: NoteId) => pos.get(a)!.y - pos.get(b)!.y
  const children: Layout['children'] = new Map()
  const parents: Layout['parents'] = new Map()
  for (const id of pos.keys()) {
    children.set(id, through(layout.children, id).sort(byY))
    parents.set(id, through(layout.parents, id).sort(byY))
  }

  const edges: LayoutEdge[] = layout.edges.filter((e) => real(e.from) && real(e.to))
  const have = new Set(edges.map((e) => `${e.from}->${e.to}`))
  for (const e of layout.edges) {
    if (e.kind === 'back' || !real(e.from) || real(e.to)) continue
    for (const to of through(layout.children, e.to)) {
      const key = `${e.from}->${to}`
      if (!have.has(key)) edges.push({ from: e.from, to, kind: 'indirect' }), have.add(key)
    }
  }

  const trees = layout.trees.map((t) => t.filter(real)).filter((t) => t.length)
  return { ...layout, layers, pos, edges, children, parents, trees }
}
