import { useMemo } from 'react'
import { availability, findCycles, searchNotes } from '../core'
import { selectQueryContext, useStore } from '../store/store'
import { StatusBadge } from './StatusBadge'

/** Flat list of notes with their derived state. Handy for checking the core logic. */
export function Inspector() {
  const s = useStore()
  const ctx = useMemo(() => selectQueryContext(s), [s.graph, s.tagIndex, s.effectiveTags])

  const ids = useMemo(() => {
    const matched = searchNotes(s.query, ctx)
    return s.showCompleted ? matched : matched.filter((id) => s.graph.notes.get(id)!.status !== 'done')
  }, [s.query, s.showCompleted, ctx])

  const cycles = useMemo(() => findCycles(s.graph), [s.graph])
  const title = (id: string) => s.graph.notes.get(id)?.title ?? id
  const tagName = (id: string) => s.tagIndex.byId.get(id)?.name ?? id

  return (
    <div className="mx-auto max-w-4xl space-y-3 p-6">
      {cycles.length > 0 && (
        <div className="rounded border border-amber-700 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
          ⚠ Dependency loops: {cycles.map((c) => c.map(title).join(' ↔ ')).join('; ')}
        </div>
      )}
      <div className="text-xs text-zinc-500">{ids.length} notes</div>
      <ul className="space-y-2">
        {ids.map((id) => {
          const note = s.graph.notes.get(id)!
          const avail = availability(s.graph, id)
          const own = new Set(note.tags)
          const inherited = [...s.effectiveTags.get(id)!].filter((t) => !own.has(t))
          return (
            <li
              key={id}
              className="cursor-pointer rounded border border-zinc-800 bg-zinc-900 p-3 hover:border-zinc-600"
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
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={avail === 'done' ? 'text-zinc-500 line-through' : ''}>{note.title}</span>
                    <StatusBadge kind={avail} />
                    {note.completion === 'exception' && <span className="rounded bg-fuchsia-900 px-1.5 text-xs">exception</span>}
                    {note.dependencyGroups.length > 1 && (
                      <span className="rounded bg-indigo-900 px-1.5 text-xs">{note.dependencyGroups.length} variants</span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1 text-xs">
                    {note.tags.map((t) => (
                      <span key={t} className="rounded bg-sky-900 px-1.5">
                        #{tagName(t)}
                      </span>
                    ))}
                    {inherited.map((t) => (
                      <span key={t} className="rounded border border-sky-900 px-1.5 text-sky-300/70" title="inherited">
                        #{tagName(t)}
                      </span>
                    ))}
                  </div>
                  {note.dependencyGroups.map((g) => (
                    <div key={g.id} className="mt-1 text-xs text-zinc-400">
                      {g.label ? `${g.label}: ` : 'depends on: '}
                      {g.deps.map((d) => title(d.noteId)).join(', ')}
                    </div>
                  ))}
                  {s.graph.dependents.get(id)!.size > 0 && (
                    <div className="text-xs text-zinc-500">afters: {[...s.graph.dependents.get(id)!].map(title).join(', ')}</div>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
