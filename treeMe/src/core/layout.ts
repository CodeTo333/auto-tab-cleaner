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
}

const TREE_GAP = 0.6

/**
 * Lays out the visible notes as left-to-right trees.
 *
 * - flow: roots have no dependencies; children are afters.
 * - goal: roots are notes nothing depends on; children are dependencies.
 *
 * Layer = longest path from a root, so a note sits right of its deepest
 * parent. Each connected group is laid out separately and stacked.
 */
export function computeLayout(graph: Graph, visible: Set<NoteId>, direction: Direction): Layout {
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
  let offset = 0
  for (const tree of trees) {
    const cols: NoteId[][] = []
    for (const id of [...tree].sort((a, b) => order.get(a)! - order.get(b)!)) {
      const l = layerOf.get(id)!
      ;(cols[l] ??= []).push(id)
    }
    orderColumns(cols, parents, children)
    const y = placeColumns(cols, parents, children)

    let height = 0
    cols.forEach((col, l) => {
      col.sort((a, b) => y.get(a)! - y.get(b)!)
      for (const id of col) {
        const yy = offset + y.get(id)!
        height = Math.max(height, y.get(id)! + 1)
        ;(layers[l] ??= []).push(id)
        pos.set(id, { layer: l, index: layers[l].length - 1, y: yy })
      }
    })
    offset += height + TREE_GAP
  }

  const byY = (a: NoteId, b: NoteId) => pos.get(a)!.y - pos.get(b)!.y
  for (const list of children.values()) list.sort(byY)
  for (const list of parents.values()) list.sort(byY)

  return { layers, pos, edges, children, parents, trees, height: Math.max(0, offset - TREE_GAP) }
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

/** Vertical positions: children start near their parents, parents center on their children. */
function placeColumns(cols: NoteId[][], parents: Map<NoteId, NoteId[]>, children: Map<NoteId, NoteId[]>) {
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
