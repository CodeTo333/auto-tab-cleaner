import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react'
import { CARD_W } from '../core'

export type RoutedEdgeType = Edge<{ points: { x: number; y: number }[] }, 'routed'>

/**
 * A link that skips columns (§5b): it curves into the gap the layout kept open
 * in each skipped column, runs straight across that column, and curves on, so
 * it never passes through a card. `points` are where it enters each column.
 */
export function RoutedEdge({ sourceX, sourceY, targetX, targetY, data, style, markerEnd }: EdgeProps<RoutedEdgeType>) {
  const stops = [{ x: sourceX, y: sourceY }]
  let path = `M ${sourceX},${sourceY}`
  const curve = (to: { x: number; y: number }) => {
    const from = stops[stops.length - 1]
    const mid = (from.x + to.x) / 2
    path += ` C ${mid},${from.y} ${mid},${to.y} ${to.x},${to.y}`
    stops.push(to)
  }
  for (const p of data?.points ?? []) {
    curve(p)
    path += ` L ${p.x + CARD_W},${p.y}`
    stops.push({ x: p.x + CARD_W, y: p.y })
  }
  curve({ x: targetX, y: targetY })
  return <BaseEdge path={path} style={style} markerEnd={markerEnd} />
}
