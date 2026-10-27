import { useMemo, useState } from 'react'
import { availability, searchNotes, wouldCreateCycle, type NoteId } from '../core'
import { selectQueryContext, useStore } from '../store/store'
import { QueryInput } from './QueryInput'
import { StatusBadge } from './StatusBadge'

const MAX_RESULTS = 30

/**
 * Quick search (Ctrl+K). In jump mode Enter goes to the note and Ctrl+Enter
 * toggles it done. In link mode Enter links the picked note.
 */
export function Palette() {
  const s = useStore()
  const mode = s.palette!
  const ctx = useMemo(() => selectQueryContext(s), [s.graph, s.tagIndex, s.effectiveTags, s.tagMatch])
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  /** Wikilinks mode: which way each linked note is linked. */
  const linked = useMemo(() => {
    if (mode.kind !== 'wikilinks') return null
    const way = new Map<NoteId, string>()
    for (const id of s.links.out.get(mode.noteId) ?? []) way.set(id, '→')
    for (const id of s.links.back.get(mode.noteId) ?? []) way.set(id, way.has(id) ? '⇄' : '←')
    return way
  }, [mode, s.links])

  const results = useMemo(() => {
    if (linked) {
      const all = [...linked.keys()]
      if (!query.trim()) return all
      const hits = new Set(searchNotes(query, ctx))
      return all.filter((id) => hits.has(id))
    }
    let ids = searchNotes(query, ctx)
    if (mode.kind === 'link') ids = ids.filter((id) => id !== mode.noteId)
    return ids.slice(0, MAX_RESULTS)
  }, [query, ctx, mode, linked])

  const loopWith = (id: NoteId) => {
    if (mode.kind !== 'link') return null
    return mode.as === 'dependency' ? wouldCreateCycle(s.graph, mode.noteId, id) : wouldCreateCycle(s.graph, id, mode.noteId)
  }

  const choose = (id: NoteId, toggle = false) => {
    s.closePalette()
    if (mode.kind === 'wikilinks') {
      if (toggle) s.toggleDone(id)
      else s.jumpTo(id)
    } else if (mode.kind === 'jump') {
      s.setLastSearch(query)
      if (toggle) s.toggleDone(id)
      else s.jumpTo(id)
    } else if (mode.as === 'dependency') {
      s.requestDependency(mode.noteId, id)
    } else {
      s.requestDependency(id, mode.noteId)
    }
  }

  const title =
    mode.kind === 'jump'
      ? 'Search notes'
      : mode.kind === 'wikilinks'
      ? `Notes linked with [[…]] to and from “${s.graph.notes.get(mode.noteId)?.title || 'untitled'}” (→ it links to · ← links to it)`
      : `Pick a note ${mode.as === 'dependency' ? 'that' : 'that depends on'} “${s.graph.notes.get(mode.noteId)?.title}”${
          mode.as === 'dependency' ? ' depends on' : ''
        }`

  return (
    <div className="fixed inset-0 z-40 flex justify-center bg-black/50 pt-[12vh]" onMouseDown={s.closePalette}>
      <div className="h-fit w-[36rem] rounded-lg bg-zinc-900 p-3 shadow-xl ring-1 ring-zinc-700" onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-2 text-xs text-zinc-400">{title}</div>
        <QueryInput
          autoFocus
          tagHints
          value={query}
          onChange={(v) => {
            setQuery(v)
            setActive(0)
          }}
          placeholder="Words, #tags, is:blocked …"
          onKeyDown={(e) => {
            const down = e.key === 'ArrowDown' || (e.ctrlKey && (e.key === 'n' || e.key === 'j'))
            const up = e.key === 'ArrowUp' || (e.ctrlKey && (e.key === 'p' || e.key === 'k'))
            if (down || up) {
              e.preventDefault()
              e.stopPropagation() // Ctrl+K cycles here instead of reopening the palette
              const n = results.length || 1
              setActive((a) => (a + (down ? 1 : n - 1)) % n)
            } else if (e.key === 'Enter' && results[active]) {
              e.preventDefault()
              choose(results[active], e.ctrlKey || e.metaKey)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              s.closePalette()
            }
          }}
        />
        <ul className="mt-2 max-h-[50vh] overflow-y-auto text-sm">
          {results.map((id, i) => {
            const note = s.graph.notes.get(id)!
            const loop = loopWith(id)
            return (
              <li
                key={id}
                ref={(el) => void (i === active && el?.scrollIntoView({ block: 'nearest' }))}
                className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 ${i === active ? 'bg-sky-900/70' : 'hover:bg-zinc-800'}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(id)}
              >
                {linked && <span className="w-4 shrink-0 text-center text-violet-300">{linked.get(id)}</span>}
                <span className="flex-1 truncate">{note.title || <em className="text-zinc-500">untitled</em>}</span>
                {loop && <span className="text-xs text-amber-400">⚠ loop</span>}
                <span className="truncate text-xs text-zinc-500">
                  {[...(s.effectiveTags.get(id) ?? [])].map((t) => `#${s.tagIndex.byId.get(t)?.name ?? t}`).join(' ')}
                </span>
                <StatusBadge kind={availability(s.graph, id)} />
              </li>
            )
          })}
          {results.length === 0 && (
            <li className="px-2 py-3 text-zinc-500">
              {linked && linked.size === 0 ? 'No [[links]] to or from this note yet. Type [[ in its todo or notes to add one.' : 'No matches'}
            </li>
          )}
        </ul>
        {mode.kind !== 'link' && (
          <div className="mt-2 text-xs text-zinc-500">
            <kbd>Ctrl+J</kbd>/<kbd>Ctrl+K</kbd> move · <kbd>Enter</kbd> go to · <kbd>Ctrl+Enter</kbd> toggle done · <kbd>Esc</kbd> close{mode.kind === 'jump' && (
              <>
                {' '}
                · then <kbd>n</kbd>/<kbd>N</kbd> step through the matches
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
