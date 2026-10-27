import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeChange,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useEffect, useMemo, useRef } from 'react'
import { availability, canvasPos, GAP_X, GAP_Y, type NoteId } from '../core'
import { cycleHub, useStore, type LinkColors } from '../store/store'
import { activeQuery, getSoftLeaves, getSurround, getView } from '../store/view'
import { CARD_H, CARD_W, NoteCard, type NoteNode } from './NoteCard'
import { RoutedEdge } from './RoutedEdge'

const HOME = { x: 32, y: 24, zoom: 0.9 }
const MIN_ZOOM = 0.15
const MAX_ZOOM = 2
const ZOOM_STEP = 1.2
/** Keep the cursor at least this far (px) from the pane edge. */
const EDGE_MARGIN = 40
const nodeTypes = { note: NoteCard }
const edgeTypes = { routed: RoutedEdge }

const EDGE_STYLE = {
  direct: { stroke: 'rgb(113 113 122)', strokeWidth: 1.5 },
  indirect: { stroke: 'rgb(113 113 122)', strokeWidth: 1.5, strokeDasharray: '5 4' },
  back: { stroke: 'rgb(245 158 11)', strokeWidth: 2 },
}

function Tree() {
  const s = useStore()
  const { visible, layout } = useStore(getView)
  const offsets = s.offsets[s.direction]
  const flow = useReactFlow()
  const pane = useRef<HTMLDivElement>(null)
  const hovered = useRef<string | null>(null)
  // While { / } cycle through a card's links, that card stays lit (whatever
  // the setting); otherwise the card the cursor is on, for highlighting its links.
  const hub = cycleHub(s)
  const cycling = hub && layout.pos.has(hub) ? hub : null
  const lit = cycling ?? (s.hoverLinks && s.selectedId && layout.pos.has(s.selectedId) ? s.selectedId : null)

  // zs: whole trees move so the surrounded one sits in the middle and the rest ring it.
  const sur = useStore(getSurround)
  const soft = useStore(getSoftLeaves)
  const shift = sur?.shift

  /** Computed spot (plus the zs shift), used for dragging offsets. */
  const basePos = (id: NoteId) => {
    const p = canvasPos(layout, id)
    const d = shift?.get(id)
    return d ? { x: p.x + d.x, y: p.y + d.y } : p
  }
  /** Where the card actually is: computed spot plus any drag offset. */
  const posOf = (id: NoteId) => {
    if (!layout.pos.has(id)) return null
    const b = basePos(id)
    const o = offsets[id]
    return o ? { x: b.x + o.x, y: b.y + o.y } : b
  }

  const nodes: NoteNode[] = useMemo(
    () =>
      [...layout.pos.keys()].map((id) => {
        const note = s.graph.notes.get(id)!
        return {
          id,
          type: 'note',
          position: posOf(id)!,
          data: {
            note,
            availability: availability(s.graph, id),
            tagNames: note.tags.map((t) => s.tagIndex.byId.get(t)?.name ?? t),
            selected: id === s.selectedId,
            hub: id === cycling,
            softLook: !s.softLeaves && s.softLeafLook !== 'same' && soft.has(id) && availability(s.graph, id) === 'available' ? s.softLeafLook : undefined,
            badge: s.availableBadge.on ? s.availableBadge.color : undefined,
            links: new Set([...(s.links.out.get(id) ?? []), ...(s.links.back.get(id) ?? [])]).size,
            marked: !!s.marks[id],
            onToggleDone: () => s.toggleDone(id),
            onTodoChange: (todo: string) => void s.updateNote(id, { todo }),
          },
        }
      }),
    [layout, shift, offsets, s.graph, s.tagIndex, s.selectedId, s.marks, cycling, soft, s.softLeaves, s.softLeafLook, s.availableBadge, s.links],
  )

  // Links that skip columns go through the gaps the layout kept for them,
  // unless an end was dragged away (then the gaps no longer line up).
  const routeOf = (from: NoteId, to: NoteId) => {
    const route = layout.routes.get(`${from}->${to}`)
    if (!route || offsets[from] || offsets[to]) return null
    const d = shift?.get(from) ?? { x: 0, y: 0 }
    return route.map((p) => ({ x: p.layer * (CARD_W + GAP_X) + d.x, y: p.y * (CARD_H + GAP_Y) + CARD_H / 2 + d.y }))
  }

  const edges: Edge[] = useMemo(
    () =>
      layout.edges.map((e) => {
        const points = routeOf(e.from, e.to)
        // The cursor's card lights up its links and fades the rest.
        const glow = !lit ? null : e.to === lit ? s.linkColors.in : e.from === lit ? s.linkColors.out : undefined
        // Cycling with { / }: the link to the card the cursor is on is drawn thicker.
        const current = cycling && s.selectedId !== cycling && (e.from === s.selectedId || e.to === s.selectedId)
        const style =
          glow === null
            ? EDGE_STYLE[e.kind]
            : glow
              ? { ...EDGE_STYLE[e.kind], stroke: glow, strokeWidth: current ? 4.5 : 2.5 }
              : { ...EDGE_STYLE[e.kind], opacity: 0.25 }
        return {
          id: `${e.from}->${e.to}`,
          source: e.from,
          target: e.to,
          ...(points ? { type: 'routed', data: { points } } : {}),
          animated: e.kind === 'back',
          style,
          zIndex: glow ? 1 : 0,
          markerEnd: { type: MarkerType.ArrowClosed, color: style.stroke, width: 16, height: 16 },
          label: e.kind === 'back' ? 'loop' : undefined,
          labelStyle: { fill: 'rgb(245 158 11)', fontSize: 10 },
          labelBgStyle: { fill: 'rgb(24 24 27)' },
        }
      }),
    [layout, shift, offsets, lit, s.linkColors, cycling, s.selectedId],
  )

  const centerOn = (id: NoteId, minZoom: number) => {
    const p = posOf(id)
    if (!p) return false
    flow.setCenter(p.x + CARD_W / 2, p.y + CARD_H / 2, { zoom: Math.max(flow.getZoom(), minZoom), duration: 300 })
    return true
  }

  // When the filter, direction, isolation or focus changes, stay on the selected
  // note if it's still shown; otherwise start back at the top-left.
  useEffect(() => {
    if (s.selectedId && centerOn(s.selectedId, 0.5)) return
    flow.setViewport({ ...HOME, zoom: Math.max(flow.getZoom(), 0.5) })
  }, [activeQuery(s), s.tab, s.direction, s.isolateId, s.focusId])

  // Pan to a note on request (search palette, new note, zz).
  useEffect(() => {
    if (s.centerRequest) centerOn(s.centerRequest.id, 0.8)
  }, [s.centerRequest])

  useEffect(() => {
    if (s.viewportReset) flow.setViewport(HOME, { duration: 300 })
  }, [s.viewportReset])

  // F: fit every visible card. zf: fit only the tree under the cursor
  // (or under the mouse when there's no cursor).
  useEffect(() => {
    if (!s.fitRequest) return
    const opts = { padding: 0.08, duration: 300, minZoom: MIN_ZOOM, maxZoom: 1 }
    if (!s.fitRequest.tree) return void flow.fitView(opts)
    const id = s.selectedId && layout.pos.has(s.selectedId) ? s.selectedId : hovered.current
    const tree = id && layout.trees.find((t) => t.includes(id))
    if (tree) void flow.fitView({ ...opts, nodes: tree.map((n) => ({ id: n })) })
  }, [s.fitRequest])

  // zs: once the trees have moved, fit them all around the middle one.
  useEffect(() => {
    if (!s.surroundId) return
    const t = setTimeout(() => void flow.fitView({ padding: 0.06, duration: 400, minZoom: MIN_ZOOM, maxZoom: 1 }), 30)
    return () => clearTimeout(t)
  }, [s.surroundId])

  // Zoom with - / +, keeping the cursor still if it's on screen, else the pane's center.
  useEffect(() => {
    const rect = pane.current?.getBoundingClientRect()
    if (!s.zoomRequest || !rect) return
    const { x, y, zoom } = flow.getViewport()
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * ZOOM_STEP ** s.zoomRequest.steps))
    const p = s.selectedId && posOf(s.selectedId)
    let ax = rect.width / 2
    let ay = rect.height / 2
    if (p) {
      const cx = (p.x + CARD_W / 2) * zoom + x
      const cy = (p.y + CARD_H / 2) * zoom + y
      if (cx >= 0 && cy >= 0 && cx <= rect.width && cy <= rect.height) [ax, ay] = [cx, cy]
    }
    // Keep the flow point under (ax, ay) fixed.
    const fx = (ax - x) / zoom
    const fy = (ay - y) / zoom
    flow.setViewport({ x: ax - fx * next, y: ay - fy * next, zoom: next }, { duration: 150 })
  }, [s.zoomRequest])

  // Keep the vim cursor on screen, panning only when it would leave the pane.
  useEffect(() => {
    const p = s.selectedId && posOf(s.selectedId)
    const rect = pane.current?.getBoundingClientRect()
    if (!p || !rect) return
    const { x, y, zoom } = flow.getViewport()
    const left = p.x * zoom + x
    const top = p.y * zoom + y
    const outside =
      left < EDGE_MARGIN ||
      top < EDGE_MARGIN ||
      left + CARD_W * zoom > rect.width - EDGE_MARGIN ||
      top + CARD_H * zoom > rect.height - EDGE_MARGIN
    if (outside) flow.setCenter(p.x + CARD_W / 2, p.y + CARD_H / 2, { zoom, duration: 200 })
  }, [s.selectedId])

  // Dragging a card stores its offset from the computed spot.
  const onNodesChange = (changes: NodeChange<NoteNode>[]) => {
    for (const c of changes) {
      if (c.type !== 'position' || !c.position || !layout.pos.has(c.id)) continue
      // Auto-panning at the screen edge sometimes reports NaN; keep the last good spot.
      if (!Number.isFinite(c.position.x) || !Number.isFinite(c.position.y)) continue
      const b = basePos(c.id)
      s.setOffset(c.id, { x: c.position.x - b.x, y: c.position.y - b.y })
    }
  }

  // Dragging from a card's right handle to another card's left handle makes
  // the second a child of the first in the current view direction.
  const onConnect = ({ source, target }: Connection) => {
    if (s.direction === 'flow') s.requestDependency(target, source)
    else s.requestDependency(source, target)
  }

  if (visible.size === 0) {
    // An empty search tab shows its own hint instead.
    if (s.tab === 'search' && !activeQuery(s).trim()) return null
    return <div className="grid h-full place-items-center text-zinc-500">No notes match.</div>
  }

  const dragged = Object.keys(offsets).some((id) => layout.pos.has(id))

  return (
    <div ref={pane} className="relative h-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={s.persistOffsets}
        onNodeClick={(e, n) => (e.shiftKey ? s.toggleMark(n.id) : s.select(n.id))}
        onNodeMouseEnter={(_, n) => (hovered.current = n.id)}
        onNodeMouseLeave={() => (hovered.current = null)}
        onPaneClick={() => s.select(null)}
        onConnect={onConnect}
        nodeDragThreshold={4}
        nodesFocusable={false}
        edgesFocusable={false}
        disableKeyboardA11y
        deleteKeyCode={null}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        defaultViewport={HOME}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
      >
        <Background color="rgb(39 39 42)" gap={24} />
        <Controls showInteractive={false} />
        <Legend hover={s.hoverLinks ? s.linkColors : null} />
      </ReactFlow>
      <button
        className="absolute left-3 top-3 z-10 rounded bg-zinc-900/90 px-2 py-1 text-xs text-zinc-300 ring-1 ring-zinc-700 hover:bg-zinc-800 disabled:opacity-40"
        title="Put dragged cards back and reset the zoom ( = )"
        onClick={s.resetLayout}
        disabled={!dragged}
      >
        ⟲ Reset layout
      </button>
    </div>
  )
}

function Legend({ hover }: { hover: LinkColors | null }) {
  const line = (style: { stroke: string; strokeDasharray?: string }) => (
    <svg width="28" height="8" className="shrink-0">
      <line x1="0" y1="4" x2="28" y2="4" stroke={style.stroke} strokeWidth="2" strokeDasharray={style.strokeDasharray} />
    </svg>
  )
  return (
    <div className="absolute bottom-3 right-3 z-10 space-y-1 rounded bg-zinc-900/90 px-3 py-2 text-xs text-zinc-400 ring-1 ring-zinc-800">
      <div className="flex items-center gap-2">{line(EDGE_STYLE.direct)} depends on</div>
      <div className="flex items-center gap-2">{line(EDGE_STYLE.indirect)} connected through hidden notes</div>
      <div className="flex items-center gap-2">{line({ ...EDGE_STYLE.back, strokeDasharray: '5 4' })} closes a loop</div>
      {hover && (
        <>
          <div className="flex items-center gap-2">{line({ stroke: hover.in })} into the cursor’s card</div>
          <div className="flex items-center gap-2">{line({ stroke: hover.out })} out of it</div>
        </>
      )}
      <div className="pt-1 text-zinc-500">
        <kbd>?</kbd> keys
      </div>
    </div>
  )
}

export function TreeView() {
  return (
    <ReactFlowProvider>
      <Tree />
    </ReactFlowProvider>
  )
}
