import { useEffect, useMemo, useState } from 'react'
import { availability, findCycles, openUpstream, searchNotes, type NoteId } from '../core'
import { selectQueryContext, useStore } from '../store/store'

/**
 * Phase 0 inspector: a flat, queryable list of notes showing the derived
 * state (availability, inherited tags, deps). Replaced by the tree view in Phase 1.
 */
export function Inspector() {
  const s = useStore()
  const ctx = useMemo(() => selectQueryContext(s), [s.graph, s.tagIndex, s.effectiveTags])
  const [blockedPrompt, setBlockedPrompt] = useState<NoteId | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === '.') s.toggleShowCompleted()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [s.toggleShowCompleted])

  const ids = useMemo(() => {
    const matched = searchNotes(s.query, ctx)
    return s.showCompleted ? matched : matched.filter((id) => s.graph.notes.get(id)!.status !== 'done')
  }, [s.query, s.showCompleted, ctx])

  const cycles = useMemo(() => findCycles(s.graph), [s.graph])
  const title = (id: NoteId) => s.graph.notes.get(id)?.title ?? id
  const tagName = (id: string) => s.tagIndex.byId.get(id)?.name ?? id

  const onComplete = (id: NoteId) => {
    if (availability(s.graph, id) === 'blocked') setBlockedPrompt(id)
    else void s.complete(id, 'normal')
  }

  return (
    <div className="mx-auto max-w-4xl p-6 space-y-4">
      <header className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">treeMe</h1>
        <span className="text-xs text-zinc-500">Phase 0 inspector</span>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="text-zinc-400">
            completed: {s.showCompleted ? 'shown' : 'hidden'} <kbd className="rounded bg-zinc-800 px-1">.</kbd>
          </span>
          <button className="rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700" onClick={() => void s.resetToSeed()}>
            Reset dummy data
          </button>
        </div>
      </header>

      <input
        autoFocus
        className="w-full rounded bg-zinc-900 px-3 py-2 outline-none ring-1 ring-zinc-700 focus:ring-sky-500"
        placeholder='Query: #dating #photoshop · #dogs && not #animals · #tattoo or #nyc · is:blocked · "save"'
        value={s.query}
        onChange={(e) => s.setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
      />

      {cycles.length > 0 && (
        <div className="rounded border border-amber-700 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
          ⚠ Dependency loops:{' '}
          {cycles.map((c) => c.map(title).join(' ↔ ')).join('; ')}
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
            <li key={id} className="rounded border border-zinc-800 bg-zinc-900 p-3">
              <div className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={avail === 'done'}
                  onChange={() => (avail === 'done' ? void s.reopen(id) : onComplete(id))}
                />
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={avail === 'done' ? 'line-through text-zinc-500' : ''}>{note.title}</span>
                    <Badge kind={avail} />
                    {note.completion === 'exception' && <span className="rounded bg-fuchsia-900 px-1.5 text-xs">exception</span>}
                    {note.dependencyGroups.length > 1 && (
                      <span className="rounded bg-indigo-900 px-1.5 text-xs">{note.dependencyGroups.length} variants</span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1 text-xs">
                    {note.tags.map((t) => (
                      <span key={t} className="rounded bg-sky-900 px-1.5">#{tagName(t)}</span>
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

      {blockedPrompt && (
        <BlockedDialog
          id={blockedPrompt}
          upstream={openUpstream(s.graph, blockedPrompt).map(title)}
          title={title(blockedPrompt)}
          onClose={() => setBlockedPrompt(null)}
          onChoose={(mode) => {
            void s.complete(blockedPrompt, mode)
            setBlockedPrompt(null)
          }}
        />
      )}
    </div>
  )
}

function Badge({ kind }: { kind: 'done' | 'available' | 'blocked' }) {
  const style = {
    done: 'bg-emerald-900 text-emerald-200',
    available: 'bg-sky-900 text-sky-200',
    blocked: 'bg-zinc-800 text-zinc-400',
  }[kind]
  return <span className={`rounded px-1.5 text-xs ${style}`}>{kind}</span>
}

function BlockedDialog(props: {
  id: NoteId
  title: string
  upstream: string[]
  onClose(): void
  onChoose(mode: 'exception' | 'cascade'): void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props.onClose])

  return (
    <div className="fixed inset-0 grid place-items-center bg-black/60" onClick={props.onClose}>
      <div className="w-96 space-y-3 rounded bg-zinc-900 p-4 ring-1 ring-zinc-700" onClick={(e) => e.stopPropagation()}>
        <div className="font-medium">“{props.title}” has unfinished dependencies</div>
        <ul className="list-disc pl-5 text-sm text-zinc-400">
          {props.upstream.map((u) => (
            <li key={u}>{u}</li>
          ))}
        </ul>
        <div className="flex flex-col gap-2">
          <button className="rounded bg-fuchsia-800 px-3 py-1.5 hover:bg-fuchsia-700" onClick={() => props.onChoose('exception')}>
            Complete as exception (leave those open)
          </button>
          <button className="rounded bg-emerald-800 px-3 py-1.5 hover:bg-emerald-700" onClick={() => props.onChoose('cascade')}>
            Complete those too
          </button>
          <button className="rounded px-3 py-1.5 text-zinc-400 hover:bg-zinc-800" onClick={props.onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
