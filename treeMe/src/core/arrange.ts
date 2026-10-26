import type { Layout } from './layout'
import type { NoteId } from './types'

/** Card size and spacing on the canvas (px), shared by the tree view and navigation. */
export const CARD_W = 240
export const CARD_H = 112
export const GAP_X = 90
export const GAP_Y = 22
/** Space between trees when zs rings them around the current one. */
export const SURROUND_GAP = 140

export interface Box {
  w: number
  h: number
}

type Side = 'right' | 'bottom' | 'left' | 'top'
const SIDES: Side[] = ['right', 'bottom', 'left', 'top']

/**
 * Places `boxes` around `boxes[center]` in rings, spiralling right → bottom →
 * left → top. Each side gets a strip of boxes as long as that side of
 * everything placed so far, centred on it, so the result grows evenly in every
 * direction. Bigger boxes go in the inner rings. Returns each box's top-left
 * corner (the center box sits at (0, 0)) and the order they were placed in,
 * center first, spiralling outward.
 */
export function surround(boxes: Box[], center: number, gap: number): { at: { x: number; y: number }[]; order: number[] } {
  const out = boxes.map(() => ({ x: 0, y: 0 }))
  if (!boxes[center]) return { at: out, order: boxes.map((_, i) => i) }
  const b = { left: 0, top: 0, right: boxes[center].w, bottom: boxes[center].h }
  const rest = boxes
    .map((box, i) => ({ ...box, i }))
    .filter((x) => x.i !== center)
    .sort((p, q) => q.w * q.h - p.w * p.h || p.i - q.i)
  const order = [center, ...rest.map((x) => x.i)]

  let side = 0
  while (rest.length) {
    const s = SIDES[side++ % 4]
    const vertical = s === 'right' || s === 'left'
    const room = vertical ? b.bottom - b.top : b.right - b.left
    const len = (x: Box) => (vertical ? x.h : x.w)

    // Fill the strip up to the side's length (always at least one box).
    const strip = [rest.shift()!]
    let total = len(strip[0])
    while (rest.length && total + gap + len(rest[0]) <= room) {
      total += gap + len(rest[0])
      strip.push(rest.shift()!)
    }
    const thick = Math.max(...strip.map((x) => (vertical ? x.w : x.h)))

    let along = vertical ? (b.top + b.bottom - total) / 2 : (b.left + b.right - total) / 2
    for (const x of strip) {
      if (s === 'right') out[x.i] = { x: b.right + gap, y: along }
      if (s === 'left') out[x.i] = { x: b.left - gap - x.w, y: along }
      if (s === 'bottom') out[x.i] = { x: along, y: b.bottom + gap }
      if (s === 'top') out[x.i] = { x: along, y: b.top - gap - x.h }
      along += len(x) + gap
    }

    const start = vertical ? (b.top + b.bottom - total) / 2 : (b.left + b.right - total) / 2
    if (vertical) {
      b.top = Math.min(b.top, start)
      b.bottom = Math.max(b.bottom, start + total)
    } else {
      b.left = Math.min(b.left, start)
      b.right = Math.max(b.right, start + total)
    }
    if (s === 'right') b.right += gap + thick
    if (s === 'left') b.left -= gap + thick
    if (s === 'bottom') b.bottom += gap + thick
    if (s === 'top') b.top -= gap + thick
  }
  return { at: out, order }
}

/** A note's computed spot on the canvas (top-left), before zs or dragging. */
export function canvasPos(layout: Layout, id: NoteId) {
  const p = layout.pos.get(id)!
  return { x: p.layer * (CARD_W + GAP_X), y: p.y * (CARD_H + GAP_Y) }
}

export interface Surround {
  /** How far each note's tree moves. */
  shift: Map<NoteId, { x: number; y: number }>
  /** Trees from the middle outward, the order `}` / `{` walk. */
  order: NoteId[][]
}

type Rect = { x: number; y: number; w: number; h: number }
const clash = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap

/**
 * zs: rings the other trees around the one containing `anchor`, which stays
 * where it was. Null if the anchor isn't shown.
 *
 * With `prev` (where every note sat before, e.g. before `.` showed completed
 * notes), each tree stays where it was unless it would now overlap a tree
 * already kept; only those are moved, ringed around everything that stayed.
 */
export function surroundLayout(layout: Layout, anchor: NoteId, prev?: Map<NoteId, { x: number; y: number }>): Surround | null {
  const center = layout.trees.findIndex((t) => t.includes(anchor))
  if (center < 0) return null
  const frames = layout.trees.map((tree) => {
    const ps = tree.map((id) => canvasPos(layout, id))
    const left = Math.min(...ps.map((p) => p.x))
    const top = Math.min(...ps.map((p) => p.y))
    return { left, top, w: Math.max(...ps.map((p) => p.x)) - left + CARD_W, h: Math.max(...ps.map((p) => p.y)) - top + CARD_H }
  })
  const shifts: { x: number; y: number }[] = []
  let order: number[]

  if (prev) {
    // Keep each tree's old spot (by one of its notes that was shown before) if it still fits.
    const kept: Rect[] = []
    const pending: number[] = []
    const byFirst = [center, ...layout.trees.map((_, i) => i).filter((i) => i !== center)]
    for (const i of byFirst) {
      const seen = layout.trees[i].find((id) => prev.has(id))
      if (!seen) {
        if (i === center) shifts[i] = { x: 0, y: 0 }
        else {
          pending.push(i)
          continue
        }
      } else {
        const was = prev.get(seen)!
        const at = canvasPos(layout, seen)
        shifts[i] = { x: was.x - at.x, y: was.y - at.y }
      }
      const r = { x: frames[i].left + shifts[i].x, y: frames[i].top + shifts[i].y, w: frames[i].w, h: frames[i].h }
      if (i !== center && kept.some((k) => clash(r, k, SURROUND_GAP / 4))) pending.push(i)
      else kept.push(r)
    }
    // The rest ring everything that stayed.
    if (pending.length) {
      const left = Math.min(...kept.map((k) => k.x))
      const top = Math.min(...kept.map((k) => k.y))
      const all = { w: Math.max(...kept.map((k) => k.x + k.w)) - left, h: Math.max(...kept.map((k) => k.y + k.h)) - top }
      const { at } = surround([all, ...pending.map((i) => frames[i])], 0, SURROUND_GAP)
      pending.forEach((i, k) => (shifts[i] = { x: left + at[k + 1].x - frames[i].left, y: top + at[k + 1].y - frames[i].top }))
    }
    // Middle outward, by distance from the middle tree.
    const mid = (i: number) => ({ x: frames[i].left + shifts[i].x + frames[i].w / 2, y: frames[i].top + shifts[i].y + frames[i].h / 2 })
    const c = mid(center)
    order = byFirst.slice().sort((p, q) => Math.hypot(mid(p).x - c.x, mid(p).y - c.y) - Math.hypot(mid(q).x - c.x, mid(q).y - c.y))
  } else {
    const res = surround(frames, center, SURROUND_GAP)
    order = res.order
    const home = frames[center]
    frames.forEach((f, i) => (shifts[i] = { x: res.at[i].x + home.left - f.left, y: res.at[i].y + home.top - f.top }))
  }

  const shift = new Map<NoteId, { x: number; y: number }>()
  layout.trees.forEach((tree, i) => {
    for (const id of tree) shift.set(id, shifts[i])
  })
  return { shift, order: order.map((i) => layout.trees[i]) }
}

/** Where a note sits on screen with zs on (top-left). */
export function surroundPos(layout: Layout, sur: Surround, id: NoteId) {
  const p = canvasPos(layout, id)
  const d = sur.shift.get(id)!
  return { x: p.x + d.x, y: p.y + d.y }
}
