import type { Layout } from './layout'
import type { NoteId } from './types'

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
  /** ] / [: next / previous leaf (no children) in the cursor's tree, top to bottom, wrapping. */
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
        const layer = layerOf(layout, cursor) - 1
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
        const layer = layerOf(layout, cursor) + 1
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
      const tree = layout.trees.find((t) => t.includes(cursor)) ?? []
      const leaves = tree.filter((id) => !layout.children.get(id)!.length).sort((a, b) => cmpPos(layout, a, b))
      if (!leaves.length) break
      for (let i = 0; i < n; i++) {
        if (motion === 'nextLeaf') cursor = leaves.find((id) => cmpPos(layout, id, cursor) > 0) ?? leaves[0]
        else cursor = [...leaves].reverse().find((id) => cmpPos(layout, id, cursor) < 0) ?? leaves[leaves.length - 1]
      }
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

/** Reading order on screen: top to bottom, then left to right. */
function cmpPos(layout: Layout, a: NoteId, b: NoteId): number {
  const pa = layout.pos.get(a)!
  const pb = layout.pos.get(b)!
  return pa.y - pb.y || pa.layer - pb.layer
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
