import { useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph2D, { type ForceGraphMethods, type LinkObject, type NodeObject } from 'react-force-graph-2d'
import { availability, type Availability, type NoteId } from '../core'
import { useStore, type GraphEdges } from '../store/store'
import { getView, graphPoints } from '../store/view'
import { keysFor, prettyKeys } from './keymap'

type Dot = { id: NoteId }
type Line = { kind: 'dep' | 'link' }
type DotObj = NodeObject<Dot>
type LineObj = LinkObject<Dot, Line>

const COLOR: Record<Availability, string> = { available: '#0284c7', blocked: '#52525b', done: '#065f46' }
const R = 5
const EDGE_NAMES: Record<GraphEdges, string> = { both: 'dependencies and [[links]]', deps: 'dependencies only', links: '[[links]] only' }
const endId = (end: LineObj['source']) => (typeof end === 'object' ? (end as DotObj).id : (end as NoteId))

/**
 * Graph tab: the notes the Tree tab shows (same filter, completed / focus /
 * isolate), as dots pulled together by their dependencies and `[[links]]`.
 */
export function GraphView() {
  const s = useStore()
  const { visible } = getView(s)
  const box = useRef<HTMLDivElement>(null)
  const fg = useRef<ForceGraphMethods<DotObj, LineObj>>()
  const [size, setSize] = useState({ w: 800, h: 600 })
  /** Fit once the dots settle after they change (first open, a new filter). */
  const fitted = useRef(false)
  /** Dot objects by id, kept between renders so the simulation keeps their spots. */
  const dots = useRef(new Map<NoteId, DotObj>())

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Only rebuild (and reheat the simulation) when which dots or lines exist changes, not on every edit.
  const lines: { from: NoteId; to: NoteId; kind: Line['kind'] }[] = []
  if (s.graphEdges !== 'links')
    for (const id of visible)
      for (const dep of s.graph.deps.get(id) ?? [])
        if (visible.has(dep)) lines.push(s.direction === 'flow' ? { from: dep, to: id, kind: 'dep' } : { from: id, to: dep, kind: 'dep' })
  if (s.graphEdges !== 'deps')
    for (const id of visible) for (const to of s.links.out.get(id) ?? []) if (visible.has(to)) lines.push({ from: id, to, kind: 'link' })
  const shape = JSON.stringify([[...visible].sort(), lines])

  const data = useMemo(() => {
    const nodes = [...visible].map((id) => dots.current.get(id) ?? { id })
    dots.current = new Map(nodes.map((n) => [n.id, n]))
    graphPoints.clear()
    fitted.current = false
    return { nodes, links: lines.map((l) => ({ source: l.from, target: l.to, kind: l.kind })) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape])

  // More room between dots than the defaults, so titles fit; far-off trees stop pushing.
  useEffect(() => {
    const g = fg.current
    if (!g) return
    g.d3Force('charge')?.strength(-90).distanceMax(220)
    g.d3Force('link')?.distance((l: LineObj) => (l.kind === 'link' ? 70 : 45))
    g.d3ReheatSimulation()
  }, [data])

  const syncPoints = () => {
    graphPoints.clear()
    for (const n of data.nodes) if (n.x !== undefined && n.y !== undefined) graphPoints.set(n.id, { x: n.x, y: n.y })
  }

  // Keep the cursor's dot on screen.
  useEffect(() => {
    const n = s.selectedId ? dots.current.get(s.selectedId) : undefined
    if (!fg.current || n?.x === undefined || n.y === undefined) return
    const p = fg.current.graph2ScreenCoords(n.x, n.y)
    const margin = 60
    if (p.x < margin || p.y < margin || p.x > size.w - margin || p.y > size.h - margin) fg.current.centerAt(n.x, n.y, 300)
  }, [s.selectedId])

  // zz, F, + / - (only requests made while the graph is open).
  const seen = useRef({ center: s.centerRequest, fit: s.fitRequest, zoom: s.zoomRequest })
  useEffect(() => {
    const g = fg.current
    if (!g) return
    if (s.centerRequest !== seen.current.center && s.centerRequest) {
      const n = dots.current.get(s.centerRequest.id)
      if (n?.x !== undefined) g.centerAt(n.x, n.y, 300)
    }
    if (s.fitRequest !== seen.current.fit) g.zoomToFit(300, 40)
    if (s.zoomRequest !== seen.current.zoom && s.zoomRequest) g.zoom(g.zoom() * 1.25 ** s.zoomRequest.steps, 200)
    seen.current = { center: s.centerRequest, fit: s.fitRequest, zoom: s.zoomRequest }
  }, [s.centerRequest, s.fitRequest, s.zoomRequest])

  const sel = s.selectedId
  /** Lines touching the cursor's dot light up: into it in one colour, out of it in another. */
  const lit = (l: LineObj) => (sel && s.hoverLinks ? (endId(l.target) === sel ? 'in' : endId(l.source) === sel ? 'out' : null) : null)
  const near = new Set<NoteId>()
  if (sel)
    for (const l of data.links) {
      const [a, b] = [endId(l.source), endId(l.target)]
      if (a === sel) near.add(b)
      if (b === sel) near.add(a)
    }

  const key = (k: string, tabs?: ('tree' | 'search' | 'tags' | 'graph')[]) => prettyKeys(keysFor(s.keyOverrides, k, tabs)) || 'unbound'

  return (
    <div ref={box} className="relative h-full w-full overflow-hidden bg-zinc-950">
      <ForceGraph2D<Dot, Line>
        ref={fg}
        width={size.w}
        height={size.h}
        graphData={data}
        nodeRelSize={R}
        cooldownTicks={200}
        onEngineTick={syncPoints}
        onEngineStop={() => {
          syncPoints()
          if (!fitted.current) fg.current?.zoomToFit(300, 40)
          fitted.current = true
        }}
        onNodeDragEnd={syncPoints}
        onNodeClick={(n) => s.select(n.id)}
        onBackgroundClick={() => s.closePanel()}
        nodeLabel={(n) => s.graph.notes.get(n.id)?.title || 'untitled'}
        linkColor={(l) => {
          const way = lit(l)
          if (way) return way === 'in' ? s.linkColors.in : s.linkColors.out
          return l.kind === 'link' ? 'rgba(167,139,250,0.55)' : sel ? 'rgba(113,113,122,0.35)' : 'rgba(113,113,122,0.7)'
        }}
        linkWidth={(l) => (lit(l) ? 2 : 1)}
        linkLineDash={(l) => (l.kind === 'link' ? [3, 2] : null)}
        linkDirectionalArrowLength={(l) => (l.kind === 'dep' ? 4 : 3)}
        linkDirectionalArrowRelPos={1}
        nodeCanvasObject={(n, ctx, scale) => {
          const note = s.graph.notes.get(n.id)
          if (!note || n.x === undefined || n.y === undefined) return
          const here = n.id === sel
          ctx.beginPath()
          ctx.arc(n.x, n.y, R, 0, 2 * Math.PI)
          ctx.fillStyle = COLOR[availability(s.graph, n.id)]
          ctx.fill()
          if (s.marks[n.id] || here) {
            ctx.lineWidth = 2 / scale
            ctx.strokeStyle = here ? '#38bdf8' : '#fbbf24'
            ctx.beginPath()
            ctx.arc(n.x, n.y, R + 2.5 / scale + 1, 0, 2 * Math.PI)
            ctx.stroke()
          }
          // Titles once zoomed in, and always for the cursor and what it's linked to.
          if (scale < 1.6 && !here && !near.has(n.id)) return
          const title = note.title || 'untitled'
          const text = title.length > 32 ? `${title.slice(0, 31)}…` : title
          ctx.font = `${here ? 600 : 400} ${12 / scale}px ui-sans-serif, system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'top'
          const w = ctx.measureText(text).width
          ctx.fillStyle = 'rgba(9, 9, 11, 0.8)'
          ctx.fillRect(n.x - w / 2 - 2 / scale, n.y + R + 1, w + 4 / scale, 14 / scale)
          ctx.fillStyle = here ? '#e0f2fe' : note.status === 'done' ? '#71717a' : '#d4d4d8'
          ctx.fillText(text, n.x, n.y + R + 2)
        }}
        nodePointerAreaPaint={(n, color, ctx) => {
          if (n.x === undefined || n.y === undefined) return
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(n.x, n.y, R + 2, 0, 2 * Math.PI)
          ctx.fill()
        }}
      />
      {visible.size === 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-zinc-500">No notes match the filter.</div>
      )}
      <div className="pointer-events-none absolute bottom-3 left-3 space-y-1 rounded bg-zinc-900/90 px-3 py-2 text-xs text-zinc-400 ring-1 ring-zinc-800">
        <div className="flex gap-3">
          {(['available', 'blocked', 'done'] as const).map((a) => (
            <span key={a} className="flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: COLOR[a] }} />
              {a}
            </span>
          ))}
        </div>
        <div className="flex gap-3">
          <span>— depends on ({s.direction === 'flow' ? 'arrow to what it unlocks' : 'arrow to what it needs'})</span>
          <span className="text-violet-300">┄ [[link]]</span>
        </div>
        <div>
          <kbd>{key('e', ['graph'])}</kbd> lines: {EDGE_NAMES[s.graphEdges]} · <kbd>h/j/k/l</kbd> nearest dot that way · <kbd>{key('Enter', ['tree', 'search', 'graph'])}</kbd> edit ·{' '}
          <kbd>{key('t', ['graph'])}</kbd> open in the tree · <kbd>{key('gd', ['tree', 'search', 'graph'])}</kbd> [[links]] · drag dots, scroll to zoom
        </div>
      </div>
    </div>
  )
}
