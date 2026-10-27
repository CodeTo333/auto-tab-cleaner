import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { memo } from 'react'
import { CARD_H, CARD_W, type Availability, type Note } from '../core'
import { Markdown } from './Markdown'

export { CARD_H, CARD_W }

export type NoteNodeData = {
  note: Note
  availability: Availability
  tagNames: string[]
  selected: boolean
  /** `{` / `}` are cycling through this card's links. */
  hub?: boolean
  /** Available, but not counted as a leaf (Settings → Leaves off): drawn per Settings. */
  softLook?: 'dashed' | 'plain'
  /** Colour of the "available" badge, when it's shown. */
  badge?: string
  marked: boolean
  /** Notes linked to or from this one with `[[…]]` (gd lists them). */
  links: number
  onToggleDone(): void
  onTodoChange(todo: string): void
}
export type NoteNode = Node<NoteNodeData, 'note'>

const BORDER: Record<Availability, string> = {
  available: 'border-sky-600',
  blocked: 'border-zinc-700',
  done: 'border-emerald-800',
}

export const NoteCard = memo(function NoteCard({ data }: NodeProps<NoteNode>) {
  const { note, availability, tagNames, selected, hub, softLook, badge, marked, links } = data
  const done = availability === 'done'

  return (
    <div
      style={{ width: CARD_W, height: CARD_H }}
      className={`flex flex-col overflow-hidden rounded-md border bg-zinc-900 px-2.5 py-2 text-left shadow ${
        marked ? 'border-amber-400' : softLook === 'dashed' ? 'border-dashed border-sky-600' : softLook === 'plain' ? BORDER.blocked : BORDER[availability]
      } ${
        selected ? 'ring-2 ring-sky-400' : hub ? 'ring-[3px] ring-violet-400 ring-offset-2 ring-offset-zinc-950' : ''
      } ${availability === 'blocked' ? 'opacity-70' : ''}`}
    >
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-0 !bg-zinc-500" />
      <div className="flex items-start gap-1.5">
        <input
          type="checkbox"
          className="nodrag mt-0.5 shrink-0"
          checked={done}
          onChange={data.onToggleDone}
          onClick={(e) => e.stopPropagation()}
        />
        <div className={`line-clamp-2 flex-1 text-sm font-medium leading-snug ${done ? 'text-zinc-500 line-through' : ''}`}>
          {note.title ? <Markdown inline source={note.title} /> : <em className="text-zinc-500">untitled</em>}
        </div>
        {badge && availability === 'available' && (
          <span
            className="shrink-0 rounded border px-1 text-[10px] leading-4"
            style={{ color: badge, borderColor: badge, backgroundColor: `${badge}1f` }}
            title="Available: everything it depends on is done"
          >
            available
          </span>
        )}
        {marked && (
          <span className="shrink-0 text-xs text-amber-400" title="Marked ( m ) · M shows only marked notes">
            ★
          </span>
        )}
        {note.completion === 'exception' && (
          <span className="shrink-0 rounded bg-fuchsia-900 px-1 text-[10px]" title="Completed as an exception">
            exc
          </span>
        )}
        {note.dependencyGroups.length > 1 && (
          <span className="shrink-0 rounded bg-indigo-900 px-1 text-[10px]" title="OR dependency variants">
            {note.dependencyGroups.length}×
          </span>
        )}
      </div>
      {note.todo && (
        <div className="card-fade mt-1 min-h-0 flex-1 overflow-hidden text-xs text-zinc-400">
          <Markdown source={note.todo} onChange={data.onTodoChange} />
        </div>
      )}
      {(tagNames.length > 0 || links > 0) && (
        <div className="mt-auto flex gap-1 overflow-hidden pt-1 text-[10px]">
          {links > 0 && (
            <span className="shrink-0 rounded bg-violet-950 px-1 text-violet-300" title="Notes linked to or from this one with [[…]] · gd to go to one">
              ⇄ {links}
            </span>
          )}
          {tagNames.map((t) => (
            <span key={t} className="shrink-0 rounded bg-sky-950 px-1 text-sky-300">
              #{t}
            </span>
          ))}
        </div>
      )}
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-0 !bg-zinc-500" />
    </div>
  )
})
