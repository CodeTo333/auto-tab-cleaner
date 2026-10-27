import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/store'

/**
 * Header chip for notes hidden with Space: opens a list of them (and the ones
 * shown again since), each with a checkbox to hide or show it and its title to
 * jump to it.
 */
export function HiddenMenu({ hint }: { hint: string }) {
  const s = useStore()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])

  const exists = (id: string) => s.graph.notes.has(id)
  const rows = s.tempList.filter(exists).map((id) => ({ id, hidden: s.tempHidden.includes(id) }))
  const hidden = rows.filter((r) => r.hidden)
  const shown = rows.filter((r) => !r.hidden).map((r) => r.id)

  return (
    <div ref={box} className="relative">
      <button
        className={`rounded px-2 py-1 ring-1 ${open ? 'bg-zinc-700 ring-zinc-500' : 'bg-zinc-800 ring-zinc-700 hover:bg-zinc-700'} text-zinc-300`}
        title={hint}
        onClick={() => setOpen(!open)}
      >
        ◌ {hidden.length} hidden ▾
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-80 rounded-lg bg-zinc-900 p-2 text-sm shadow-xl ring-1 ring-zinc-700">
          <div className="mb-1 px-1 text-xs text-zinc-500">Ticked notes are hidden. Click a title to go to it.</div>
          <ul className="max-h-80 overflow-y-auto">
            {rows.map(({ id, hidden }) => (
              <li key={id} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-zinc-800">
                <input type="checkbox" checked={hidden} title={hidden ? 'Show it' : 'Hide it again'} onChange={(e) => s.setTempHidden(id, e.target.checked)} />
                <button
                  className={`min-w-0 flex-1 truncate text-left hover:underline ${hidden ? 'text-zinc-400' : 'text-zinc-200'}`}
                  onClick={() => {
                    if (hidden) s.setTempHidden(id, false)
                    s.jumpTo(id)
                    setOpen(false)
                  }}
                >
                  {s.graph.notes.get(id)!.title || 'untitled'}
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-1 flex gap-3 border-t border-zinc-800 px-1 pt-2 text-xs text-zinc-400">
            <button className="hover:text-zinc-200 disabled:opacity-40" disabled={!hidden.length} onClick={s.showTempHidden}>
              show all
            </button>
            <button className="hover:text-zinc-200 disabled:opacity-40" disabled={!shown.length} onClick={() => shown.forEach((id) => s.setTempHidden(id, true))}>
              hide all again
            </button>
            <button className="ml-auto hover:text-zinc-200 disabled:opacity-40" disabled={!shown.length} title="Drop the notes that are shown again from this list" onClick={s.forgetTempShown}>
              clear shown
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
