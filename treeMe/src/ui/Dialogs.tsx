import { useEffect, useRef, type ReactNode } from 'react'
import { openUpstream } from '../core'
import { useStore } from '../store/store'

const NEXT = ['j', 'l', 'ArrowDown', 'ArrowRight', 'Tab']
const PREV = ['k', 'h', 'ArrowUp', 'ArrowLeft']

/** Esc closes; j/k (or h/l, arrows, Tab) move between the buttons, Enter/Space presses one. */
function Modal({ onClose, children }: { onClose(): void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
        return
      }
      const dir = NEXT.includes(e.key) && !e.shiftKey ? 1 : PREV.includes(e.key) || (e.key === 'Tab' && e.shiftKey) ? -1 : 0
      if (!dir || e.ctrlKey || e.metaKey || e.altKey) return
      const buttons = [...(box.current?.querySelectorAll('button') ?? [])]
      if (!buttons.length) return
      e.preventDefault()
      e.stopPropagation()
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
      buttons[Math.max(0, Math.min(buttons.length - 1, i < 0 ? 0 : i + dir))].focus()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60" onMouseDown={onClose}>
      <div
        ref={box}
        className="w-[26rem] space-y-3 rounded-lg bg-zinc-900 p-4 ring-1 ring-zinc-700 [&_button:focus]:outline-none [&_button:focus]:ring-2 [&_button:focus]:ring-sky-400"
        onMouseDown={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

/** Shown when completing a note whose dependencies aren't done. */
export function BlockedDialog() {
  const { pendingComplete: id, graph, complete, cancelComplete } = useStore()
  if (!id) return null
  const title = (n: string) => graph.notes.get(n)?.title ?? n

  return (
    <Modal onClose={cancelComplete}>
      <div className="font-medium">“{title(id)}” has unfinished dependencies</div>
      <ul className="list-disc pl-5 text-sm text-zinc-400">
        {openUpstream(graph, id).map((u) => (
          <li key={u}>{title(u)}</li>
        ))}
      </ul>
      <div className="flex flex-col gap-2">
        <button autoFocus className="rounded bg-fuchsia-800 px-3 py-1.5 hover:bg-fuchsia-700" onClick={() => void complete(id, 'exception')}>
          Complete as exception (leave those open)
        </button>
        <button className="rounded bg-emerald-800 px-3 py-1.5 hover:bg-emerald-700" onClick={() => void complete(id, 'cascade')}>
          Complete those too
        </button>
        <button className="rounded px-3 py-1.5 text-zinc-400 hover:bg-zinc-800" onClick={cancelComplete}>
          Cancel
        </button>
      </div>
      <div className="text-xs text-zinc-500">
        <kbd>j</kbd>/<kbd>k</kbd> to move · <kbd>Enter</kbd> to choose · <kbd>Esc</kbd> to cancel
      </div>
    </Modal>
  )
}

/** Shown when a new dependency would close a loop. Loops are allowed after confirming. */
export function CycleDialog() {
  const { pendingCycle, graph, confirmCycle, cancelCycle } = useStore()
  if (!pendingCycle) return null
  const title = (n: string) => graph.notes.get(n)?.title ?? n

  return (
    <Modal onClose={cancelCycle}>
      <div className="font-medium text-amber-300">⚠ This creates a dependency loop</div>
      <ol className="space-y-0.5 text-sm text-zinc-300">
        {pendingCycle.path.map((id, i) => (
          <li key={i}>
            {i > 0 && <span className="text-zinc-500">depends on → </span>}
            {title(id)}
          </li>
        ))}
      </ol>
      <div className="text-xs text-zinc-500">Nothing in a loop can be completed normally; you'd need an exception to break it.</div>
      <div className="flex justify-end gap-2">
        <button autoFocus className="rounded px-3 py-1.5 text-zinc-300 hover:bg-zinc-800" onClick={cancelCycle}>
          Cancel
        </button>
        <button className="rounded bg-amber-800 px-3 py-1.5 hover:bg-amber-700" onClick={() => void confirmCycle()}>
          Add anyway
        </button>
      </div>
    </Modal>
  )
}

/** Shift+X: confirm before deleting a note for good (undo still brings it back). */
export function DeleteDialog() {
  const { pendingDelete: id, graph, confirmDelete, cancelDelete } = useStore()
  if (!id) return null
  const note = graph.notes.get(id)
  if (!note) return null
  const deps = graph.deps.get(id)?.size ?? 0
  const afters = graph.dependents.get(id)?.size ?? 0

  return (
    <Modal onClose={cancelDelete}>
      <div className="font-medium text-red-300">Delete “{note.title || 'untitled'}”?</div>
      <div className="text-sm text-zinc-400">
        The note, its todo and body are removed
        {deps + afters > 0 && (
          <>
            , along with its links ({deps} {deps === 1 ? 'dependency' : 'dependencies'}, {afters} {afters === 1 ? 'note' : 'notes'} depending on it)
          </>
        )}
        . The linked notes themselves stay. <kbd>u</kbd> undoes it.
      </div>
      <div className="flex justify-end gap-2">
        <button autoFocus className="rounded px-3 py-1.5 text-zinc-300 hover:bg-zinc-800" onClick={cancelDelete}>
          Cancel
        </button>
        <button className="rounded bg-red-800 px-3 py-1.5 hover:bg-red-700" onClick={() => void confirmDelete()}>
          Delete
        </button>
      </div>
      <div className="text-xs text-zinc-500">
        <kbd>j</kbd>/<kbd>k</kbd> to move · <kbd>Enter</kbd> to choose · <kbd>Esc</kbd> to cancel
      </div>
    </Modal>
  )
}
