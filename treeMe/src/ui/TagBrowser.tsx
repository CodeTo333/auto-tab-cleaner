import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { compileQuery, normalizeTagName, tagCounts, tagWithDescendants, type TagId, type TagRow } from '../core'
import { selectQueryContext, useStore } from '../store/store'
import { getTagRows } from '../store/view'
import { NoteRow } from './NoteRow'

/** Inline text field for naming a tag. Enter saves, Esc cancels; a problem keeps it open. */
function NameField({ initial, onSave, onCancel }: { initial: string; onSave(name: string): Promise<string | null>; onCancel(): void }) {
  const [text, setText] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const onKey = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onCancel()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const problem = await onSave(text)
      if (problem) setError(problem)
    }
  }
  return (
    <div className="space-y-1">
      <input
        autoFocus
        className="w-full rounded bg-zinc-800 px-2 py-0.5 text-sm outline-none ring-1 ring-sky-600"
        value={text}
        onChange={(e) => (setText(e.target.value), setError(null))}
        onKeyDown={onKey}
        onBlur={onCancel}
        onFocus={(e) => e.target.select()}
        placeholder="tag-name"
      />
      {error && <div className="text-xs text-rose-400">{error}</div>}
    </div>
  )
}

/** The tag hierarchy on the left; the cursor's tag, its nesting and its notes on the right. */
export function TagBrowser() {
  const s = useStore()
  const rows = getTagRows(s)
  const filter = normalizeTagName(s.tagFilter)
  const isMatch = (r: TagRow) => !filter || r.tag.name.includes(filter)
  const matches = new Set(rows.filter(isMatch).map((r) => r.tag.id)).size
  const filterInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (s.tagFilterFocus) filterInput.current?.focus()
  }, [s.tagFilterFocus])
  const counts = useMemo(() => tagCounts(s.tagIndex, s.notes, s.effectiveTags), [s.tagIndex, s.notes, s.effectiveTags])
  const [renaming, setRenaming] = useState<string | null>(null)
  const [adding, setAdding] = useState<{ parentId?: TagId } | null>(null)
  const parentSelect = useRef<HTMLSelectElement>(null)
  const lastIndex = useRef(0)
  // Only react to requests made while the browser is open.
  const handledAction = useRef(s.tagAction?.n ?? 0)

  const index = rows.findIndex((r) => r.key === s.tagCursor)
  const row: TagRow | undefined = rows[index]
  const tag = row?.tag

  // Keep the cursor on a real row (first visit, or after its tag was deleted / moved).
  useEffect(() => {
    if (index >= 0) lastIndex.current = index
    else if (rows.length) s.setTagCursor(rows[Math.min(lastIndex.current, rows.length - 1)].key)
  }, [index, rows])

  // Keyboard requests: c (rename), m (nest), n (new).
  useEffect(() => {
    if (!s.tagAction || s.tagAction.n === handledAction.current) return
    handledAction.current = s.tagAction.n
    if (s.tagAction.kind === 'rename' && row) setRenaming(row.key)
    if (s.tagAction.kind === 'parent') parentSelect.current?.focus()
    if (s.tagAction.kind === 'new') setAdding({ parentId: tag?.id })
  }, [s.tagAction])

  const name = (id: TagId) => s.tagIndex.byId.get(id)?.name ?? id
  const pathOf = (r: TagRow) => r.key.split('/').map(name).join(' › ')

  const notes = useMemo(() => {
    if (!tag) return []
    const match = compileQuery(`#${tag.name}`, selectQueryContext(s))
    return s.notes
      .filter((n) => match(n.id) && (s.showCompleted || n.status !== 'done'))
      .sort((a, b) => Number(b.tags.includes(tag.id)) - Number(a.tags.includes(tag.id)) || a.title.localeCompare(b.title))
      .map((n) => n.id)
  }, [tag, s.notes, s.tagIndex, s.effectiveTags, s.showCompleted])

  const nestOptions = useMemo(() => {
    if (!tag) return []
    const inside = tagWithDescendants(s.tagIndex, tag.id)
    return [...s.tagIndex.byId.values()].filter((t) => !inside.has(t.id) && !tag.parentIds.includes(t.id)).sort((a, b) => a.name.localeCompare(b.name))
  }, [tag, s.tagIndex])

  const c = tag ? counts.get(tag.id) : undefined

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-80 shrink-0 flex-col border-r border-zinc-800">
        <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2 text-xs text-zinc-500">
          <span>
            {s.tagIndex.byId.size === 0 ? 'No tags yet' : filter ? `${matches} of ${s.tagIndex.byId.size} tags` : `${s.tagIndex.byId.size} tags`}
          </span>
          <button className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-200 hover:bg-zinc-700" title="New tag ( n )" onClick={() => setAdding({})}>
            + Tag
          </button>
        </div>
        <div className="border-b border-zinc-800 px-3 py-2">
          <input
            ref={filterInput}
            className="w-full rounded bg-zinc-900 px-2 py-1 text-sm outline-none ring-1 ring-zinc-700 focus:ring-sky-500"
            placeholder="Search tags… ( / )"
            value={s.tagFilter}
            onChange={(e) => s.setTagFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== 'Escape') return
              e.preventDefault()
              e.currentTarget.blur()
              // Enter lands on the first match.
              const first = getTagRows(useStore.getState()).find((r) => r.tag.name.includes(filter))
              if (e.key === 'Enter' && first) s.setTagCursor(first.key)
            }}
          />
        </div>
        {adding && (
          <div className="space-y-1 border-b border-zinc-800 px-3 py-2 text-xs text-zinc-400">
            <div>New tag{adding.parentId && <> under #{name(adding.parentId)}</>}</div>
            <NameField
              initial=""
              onCancel={() => setAdding(null)}
              onSave={async (n) => {
                const problem = await s.createTag(n, adding.parentId)
                if (!problem) setAdding(null)
                return problem
              }}
            />
          </div>
        )}
        <ul className="min-h-0 flex-1 overflow-y-auto py-1 text-sm">
          {rows.map((r) => {
            const active = r.key === s.tagCursor
            const n = counts.get(r.tag.id)
            return (
              <li
                key={r.key}
                ref={(el) => void (active && el?.scrollIntoView({ block: 'nearest' }))}
                className={`flex cursor-pointer items-center gap-2 py-0.5 pr-3 ${active ? 'bg-sky-950 text-sky-100' : 'hover:bg-zinc-900'} ${
                  isMatch(r) ? '' : 'text-zinc-500'
                }`}
                style={{ paddingLeft: 12 + r.depth * 16 }}
                onClick={() => s.setTagCursor(r.key)}
                onDoubleClick={() => s.showTag(r.tag.id, 'tree')}
              >
                {renaming === r.key ? (
                  <div className="flex-1" onClick={(e) => e.stopPropagation()}>
                    <NameField
                      initial={r.tag.name}
                      onCancel={() => setRenaming(null)}
                      onSave={async (text) => {
                        const problem = await s.renameTag(r.tag.id, text)
                        if (!problem) setRenaming(null)
                        return problem
                      }}
                    />
                  </div>
                ) : (
                  <>
                    <span className="flex-1 truncate">
                      {r.depth > 0 && <span className="text-zinc-600">└ </span>}#{r.tag.name}
                    </span>
                    <span className="text-xs tabular-nums text-zinc-500" title={`${n?.open ?? 0} open of ${n?.all ?? 0} notes`}>
                      {n?.open ?? 0}
                      <span className="text-zinc-700">/{n?.all ?? 0}</span>
                    </span>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </aside>

      <section className="min-w-0 flex-1 overflow-y-auto p-6">
        {!tag || !row ? (
          <div className="text-sm text-zinc-500">Pick a tag on the left, or press <kbd>n</kbd> to make one.</div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            <div className="flex flex-wrap items-baseline gap-3">
              <h2 className="text-lg font-semibold">#{tag.name}</h2>
              {row.depth > 0 && <span className="text-sm text-zinc-500">{pathOf(row)}</span>}
              <div className="ml-auto flex gap-2 text-sm">
                <button className="rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700" title="( t )" onClick={() => s.showTag(tag.id, 'tree')}>
                  Show in tree
                </button>
                <button className="rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700" title="( Enter )" onClick={() => s.showTag(tag.id, 'search')}>
                  Search
                </button>
                <button className="rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700" title="( c )" onClick={() => setRenaming(row.key)}>
                  Rename
                </button>
                <button className="rounded px-2 py-1 text-rose-300 hover:bg-rose-950" title="( dd ) Notes lose the tag; u undoes it" onClick={() => void s.deleteTag(tag.id)}>
                  Delete
                </button>
              </div>
            </div>

            <div className="text-sm text-zinc-400">
              {c?.open ?? 0} open of {c?.all ?? 0} notes match <code>#{tag.name}</code> (tagged directly on {c?.own ?? 0}; the rest
              inherit it or carry a tag nested under it).
            </div>

            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-zinc-500">Nested under</span>
              {tag.parentIds.filter((p) => s.tagIndex.byId.has(p)).length === 0 && <span className="text-zinc-600">nothing (top level)</span>}
              {tag.parentIds
                .filter((p) => s.tagIndex.byId.has(p))
                .map((p) => (
                  <span key={p} className="flex items-center gap-1 rounded bg-sky-950 px-1.5 text-sky-200">
                    #{name(p)}
                    <button className="text-sky-500 hover:text-white" title="Un-nest" onClick={() => void s.removeTagParent(tag.id, p)}>
                      ✕
                    </button>
                  </span>
                ))}
              <select
                ref={parentSelect}
                className="rounded bg-zinc-800 px-1 py-0.5 text-sm text-zinc-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
                value=""
                title="Nest under another tag ( m )"
                onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
                onChange={async (e) => {
                  const target = e.currentTarget
                  const problem = await s.addTagParent(tag.id, e.target.value)
                  if (problem) s.showToast(problem)
                  target.blur()
                }}
              >
                <option value="">+ nest under…</option>
                {nestOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    #{t.name}
                  </option>
                ))}
              </select>
            </div>

            {(s.tagIndex.children.get(tag.id)?.size ?? 0) > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-zinc-500">Contains</span>
                {[...s.tagIndex.children.get(tag.id)!].map((id) => (
                  <button
                    key={id}
                    className="rounded bg-zinc-800 px-1.5 hover:bg-zinc-700"
                    onClick={() => {
                      const child = rows.find((r) => r.tag.id === id && r.key.startsWith(row.key + '/'))
                      if (child) s.setTagCursor(child.key)
                    }}
                  >
                    #{name(id)}
                  </button>
                ))}
              </div>
            )}

            <div>
              <div className="mb-2 text-xs text-zinc-500">
                {notes.length} {s.showCompleted ? '' : 'open '}
                {notes.length === 1 ? 'note' : 'notes'}
                {!s.showCompleted && ' · completed hidden ( . )'}
              </div>
              <ul className="space-y-2">
                {notes.map((id) => (
                  <NoteRow key={id} id={id} active={s.panelOpen && id === s.selectedId} />
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
