import { useEffect, useRef } from 'react'
import { availability, type NoteId } from '../core'
import { useStore } from '../store/store'
import { Markdown } from './Markdown'
import { StatusBadge } from './StatusBadge'

interface Props {
  id: NoteId
  /** Under the vim cursor: highlighted and scrolled into view. */
  active?: boolean
}

/** One note in the tag browser's list. Click opens it in the editor. */
export function NoteRow({ id, active }: Props) {
  const s = useStore()
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const note = s.graph.notes.get(id)
  if (!note) return null
  const avail = availability(s.graph, id)
  const own = new Set(note.tags)
  const inherited = [...(s.effectiveTags.get(id) ?? [])].filter((t) => !own.has(t))
  const tagName = (t: string) => s.tagIndex.byId.get(t)?.name ?? t

  return (
    <li
      ref={row}
      className={`cursor-pointer rounded border bg-zinc-900 px-3 py-2 hover:border-zinc-600 ${
        active ? 'border-sky-500 ring-1 ring-sky-500' : 'border-zinc-800'
      }`}
      onClick={() => s.select(id)}
    >
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={avail === 'done'}
          onClick={(e) => e.stopPropagation()}
          onChange={() => s.toggleDone(id)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={avail === 'done' ? 'text-zinc-500 line-through' : ''}>
              {note.title ? <Markdown inline source={note.title} /> : <em className="text-zinc-500">untitled</em>}
            </span>
            <StatusBadge kind={avail} />
            {note.completion === 'exception' && <span className="rounded bg-fuchsia-900 px-1.5 text-xs">exception</span>}
            {note.dependencyGroups.length > 1 && (
              <span className="rounded bg-indigo-900 px-1.5 text-xs">{note.dependencyGroups.length} variants</span>
            )}
            <button
              className="ml-auto text-xs text-zinc-500 hover:text-sky-300"
              title="Show in the tree ( t )"
              onClick={(e) => {
                e.stopPropagation()
                s.setTab('tree')
                s.jumpTo(id)
              }}
            >
              tree ↗
            </button>
          </div>
          {(note.tags.length > 0 || inherited.length > 0) && (
            <div className="mt-1 flex flex-wrap gap-1 text-xs">
              {note.tags.map((t) => (
                <span key={t} className="rounded bg-sky-900 px-1.5">
                  #{tagName(t)}
                </span>
              ))}
              {inherited.map((t) => (
                <span key={t} className="rounded border border-sky-900 px-1.5 text-sky-300/70" title="Inherited from a note that depends on this one">
                  #{tagName(t)}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </li>
  )
}
