import { useEffect, useRef, useState } from 'react'
import { availability, type NoteId } from '../core'
import { useStore } from '../store/store'
import { Markdown } from './Markdown'
import { MarkdownEditor } from './MarkdownEditor'
import { QueryInput } from './QueryInput'
import { StatusBadge } from './StatusBadge'

/**
 * The last focus request already acted on. The panel remounts for every note the
 * cursor moves to, so without this a stale request would grab the keyboard again.
 */
let handledFocus = 0

/** Side panel for the selected note. */
export function NoteEditor({ id }: { id: NoteId }) {
  const s = useStore()
  const note = s.graph.notes.get(id)
  const [preview, setPreview] = useState(false)
  const [tagDraft, setTagDraft] = useState('')
  const titleInput = useRef<HTMLInputElement>(null)
  /** The title when its box took focus: links follow the rename once it loses focus. */
  const titleBefore = useRef<string | null>(null)
  const finishRename = () => {
    const before = titleBefore.current
    titleBefore.current = null
    if (before !== null) void useStore.getState().renameLinks(id, before)
  }
  // Also when the panel closes (or moves to another note) mid-rename.
  useEffect(() => finishRename, [])

  // Enter / i in nav mode, or a freshly created note. Moving the cursor never focuses.
  useEffect(() => {
    if (s.editFocus > handledFocus) {
      handledFocus = s.editFocus
      setPreview(false)
      requestAnimationFrame(() => titleInput.current?.focus())
    }
  }, [s.editFocus])

  if (!note) return null

  const title = (n: NoteId) => s.graph.notes.get(n)?.title || 'untitled'
  const tagName = (t: string) => s.tagIndex.byId.get(t)?.name ?? t
  const own = new Set(note.tags)
  const inherited = [...(s.effectiveTags.get(id) ?? [])].filter((t) => !own.has(t))
  const afters = [...s.graph.dependents.get(id)!]
  const avail = availability(s.graph, id)
  const linksOut = s.links.out.get(id) ?? []
  const linksIn = s.links.back.get(id) ?? []
  const missing = s.links.missing.get(id) ?? []

  const addTags = async () => {
    const names = tagDraft.split(/\s+/).map((w) => w.replace(/^#/, '')).filter(Boolean)
    if (names.length === 0) return
    const ids = await Promise.all(names.map((n) => s.ensureTag(n)))
    await s.updateNote(id, { tags: [...new Set([...note.tags, ...ids])] })
    setTagDraft('')
  }


  return (
    <aside className="flex h-full w-[26rem] shrink-0 flex-col gap-3 overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-4 text-sm">
      <div className="flex items-center gap-2">
        <StatusBadge kind={avail} />
        {note.completion === 'exception' && <span className="rounded bg-fuchsia-900 px-1.5 text-xs">exception</span>}
        <div className="ml-auto flex gap-1">
          <button className="rounded px-2 py-0.5 hover:bg-zinc-800" onClick={() => s.toggleDone(id)}>
            {avail === 'done' ? 'Reopen' : 'Complete'}
          </button>
          <button
            className={`rounded px-2 py-0.5 hover:bg-zinc-800 ${s.isolateId === id ? 'text-sky-300' : ''}`}
            title="Show only this note's tree"
            onClick={() => s.setIsolate(s.isolateId === id ? null : id)}
          >
            {s.isolateId === id ? 'Show all' : 'Isolate tree'}
          </button>
          <button
            className={`rounded px-2 py-0.5 hover:bg-zinc-800 ${s.focusId === id ? 'text-emerald-300' : ''}`}
            title="Show only this note and what it depends on ( f )"
            onClick={() => s.setFocus(s.focusId === id ? null : id)}
          >
            {s.focusId === id ? 'Unfocus' : 'Focus'}
          </button>
          <button
            className={`rounded px-2 py-0.5 hover:bg-zinc-800 ${s.marks[id] ? 'text-amber-300' : ''}`}
            title="Mark ( m ) · M shows only marked notes"
            onClick={() => s.toggleMark(id)}
          >
            {s.marks[id] ? '★ Marked' : '☆ Mark'}
          </button>
          <button className="rounded px-2 py-0.5 hover:bg-zinc-800" onClick={() => setPreview((p) => !p)}>
            {preview ? 'Edit' : 'Preview'}
          </button>
          <button className="rounded px-2 py-0.5 text-zinc-500 hover:bg-zinc-800" onClick={s.closePanel} title="Close (Esc)">
            ✕
          </button>
        </div>
      </div>

      <Section label="Title">
        {preview ? (
          <Markdown source={note.title} className="text-base font-medium" />
        ) : (
          <input
            key={id}
            ref={titleInput}
            className="w-full rounded bg-zinc-900 px-2 py-1.5 text-base outline-none ring-1 ring-zinc-800 focus:ring-sky-500"
            value={note.title}
            placeholder="What is this?"
            onChange={(e) => void s.updateNote(id, { title: e.target.value })}
            onFocus={() => (titleBefore.current = note.title)}
            onBlur={finishRename}
            onKeyDown={(e) => (e.key === 'Escape' || e.key === 'Enter') && e.currentTarget.blur()}
          />
        )}
      </Section>

      <Section label="Todo">
        {preview ? (
          <Markdown source={note.todo} onChange={(todo) => void s.updateNote(id, { todo })} />
        ) : (
          <MarkdownEditor
            key={`${id}-todo`}
            noteId={id}
            value={note.todo}
            vimMode={s.vimEditing}
            placeholder="- [ ] what needs doing"
            onChange={(todo) => void s.updateNote(id, { todo })}
          />
        )}
      </Section>

      <Section label="Notes">
        {preview ? (
          <Markdown source={note.body} onChange={(body) => void s.updateNote(id, { body })} />
        ) : (
          <MarkdownEditor
            key={`${id}-body`}
            noteId={id}
            value={note.body}
            vimMode={s.vimEditing}
            minHeight="8rem"
            placeholder="Anything else, in markdown…"
            onChange={(body) => void s.updateNote(id, { body })}
          />
        )}
      </Section>

      <Section label="Tags">
        <div className="flex flex-wrap gap-1">
          {note.tags.map((t) => (
            <span key={t} className="flex items-center gap-1 rounded bg-sky-900 px-1.5 text-xs">
              #{tagName(t)}
              <button className="text-sky-300 hover:text-white" onClick={() => void s.updateNote(id, { tags: note.tags.filter((x) => x !== t) })}>
                ×
              </button>
            </span>
          ))}
          {inherited.map((t) => (
            <span key={t} className="rounded border border-sky-900 px-1.5 text-xs text-sky-300/70" title="Inherited from notes that depend on this">
              #{tagName(t)}
            </span>
          ))}
        </div>
        <QueryInput
          className="mt-1.5"
          value={tagDraft}
          onChange={setTagDraft}
          placeholder="#tag then Enter (new tags are created)"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void addTags()
            }
          }}
        />
      </Section>

      <Section label="Depends on">
        {note.dependencyGroups.length === 0 && <div className="text-zinc-500">Nothing — this is a starting point.</div>}
        {note.dependencyGroups.map((g) => (
          <div key={g.id} className="space-y-0.5">
            {note.dependencyGroups.length > 1 && <div className="text-xs text-indigo-300">{g.label ?? g.id} — all of:</div>}
            {g.deps.map((d) => (
              <LinkRow
                key={d.noteId}
                title={title(d.noteId)}
                done={s.graph.notes.get(d.noteId)?.status === 'done'}
                onOpen={() => s.jumpTo(d.noteId)}
                onRemove={() => void s.removeDependency(id, d.noteId)}
              />
            ))}
          </div>
        ))}
        <LinkButtons
          onExisting={() => s.openPalette({ kind: 'link', noteId: id, as: 'dependency' })}
          onNew={() => void s.newLinkedNote(id, 'dependency')}
        />
      </Section>

      <Section label="Afters (depend on this)">
        {afters.length === 0 && <div className="text-zinc-500">Nothing depends on this yet.</div>}
        {afters.map((a) => (
          <LinkRow
            key={a}
            title={title(a)}
            done={s.graph.notes.get(a)?.status === 'done'}
            onOpen={() => s.jumpTo(a)}
            onRemove={() => void s.removeDependency(a, id)}
          />
        ))}
        <LinkButtons onExisting={() => s.openPalette({ kind: 'link', noteId: id, as: 'after' })} onNew={() => void s.newLinkedNote(id, 'after')} />
      </Section>

      <Section label="Links ( [[title]] in the todo or notes )">
        {linksOut.length + missing.length + linksIn.length === 0 && (
          <div className="text-zinc-500">
            None yet. Type <code>[[</code> in the todo or notes to link a note.
          </div>
        )}
        {linksOut.length + missing.length > 0 && <div className="text-xs text-violet-300">Links to</div>}
        {linksOut.map((n) => (
          <LinkRow key={n} title={title(n)} done={s.graph.notes.get(n)?.status === 'done'} onOpen={() => s.jumpTo(n)} />
        ))}
        {missing.map((t) => (
          <div key={t} className="flex items-center gap-2 px-1 text-zinc-400">
            <span className="flex-1 truncate italic">{t}</span>
            <button className="text-xs text-zinc-500 hover:text-sky-300" title="No note has this title yet" onClick={() => s.openLink(t)}>
              + make it
            </button>
          </div>
        ))}
        {linksIn.length > 0 && <div className="mt-1 text-xs text-violet-300">Linked from</div>}
        {linksIn.map((n) => (
          <LinkRow key={n} title={title(n)} done={s.graph.notes.get(n)?.status === 'done'} onOpen={() => s.jumpTo(n)} />
        ))}
      </Section>

      <button
        className="mt-auto self-start rounded px-2 py-1 text-xs text-red-400 hover:bg-red-950"
        title="Delete the note ( Shift+X )"
        onClick={() => s.requestDelete(id)}
      >
        Delete note
      </button>
    </aside>
  )
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-1 text-xs uppercase tracking-wide text-zinc-500">{label}</div>
      {children}
    </section>
  )
}

function LinkRow(props: { title: string; done: boolean; onOpen(): void; onRemove?(): void }) {
  return (
    <div className="group flex items-center gap-2 rounded px-1 hover:bg-zinc-900">
      <button className={`flex-1 truncate text-left ${props.done ? 'text-zinc-500 line-through' : ''}`} onClick={props.onOpen}>
        {props.title}
      </button>
      {props.onRemove && (
        <button className="invisible text-zinc-500 hover:text-red-400 group-hover:visible" onClick={props.onRemove} title="Remove link">
          ×
        </button>
      )}
    </div>
  )
}

function LinkButtons(props: { onExisting(): void; onNew(): void }) {
  return (
    <div className="mt-1 flex gap-2 text-xs">
      <button className="rounded bg-zinc-800 px-2 py-0.5 hover:bg-zinc-700" onClick={props.onExisting}>
        + existing
      </button>
      <button className="rounded bg-zinc-800 px-2 py-0.5 hover:bg-zinc-700" onClick={props.onNew}>
        + new
      </button>
    </div>
  )
}
