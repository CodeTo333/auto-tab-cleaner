import { useEffect } from 'react'
import { useStore, type Tab } from './store/store'
import { BlockedDialog, CycleDialog } from './ui/Dialogs'
import { HelpOverlay } from './ui/HelpOverlay'
import { Inspector } from './ui/Inspector'
import { createKeyHandler } from './ui/keymap'
import { NoteEditor } from './ui/NoteEditor'
import { Palette } from './ui/Palette'
import { QueryInput } from './ui/QueryInput'
import { Toast } from './ui/Toast'
import { TreeView } from './ui/TreeView'

const isEditable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))

export default function App() {
  const s = useStore()

  useEffect(() => {
    void s.load()
  }, [s.load])

  useEffect(() => {
    const handleKey = createKeyHandler()
    const onKey = (e: KeyboardEvent) => {
      const st = useStore.getState()
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault()
        st.openPalette({ kind: 'jump' })
        return
      }
      // Typing in a field, or a dialog is open: leave the keys alone.
      if (isEditable(e.target) || st.palette || st.pendingComplete || st.pendingCycle) return
      if (e.altKey) return
      if (handleKey(e)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!s.loaded) return <div className="p-6 text-zinc-500">Loading…</div>

  const { past, future } = s.history
  const lastDone = past[past.length - 1]
  const nextRedo = future[future.length - 1]

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center gap-3 border-b border-zinc-800 px-4 py-2 text-sm">
        <h1 className="font-semibold">treeMe</h1>
        <nav className="flex gap-1">
          {(['tree', 'list'] as Tab[]).map((t) => (
            <button
              key={t}
              className={`rounded px-2 py-1 capitalize ${s.tab === t ? 'bg-zinc-800' : 'text-zinc-400 hover:bg-zinc-900'}`}
              onClick={() => s.setTab(t)}
            >
              {t}
            </button>
          ))}
        </nav>
        <QueryInput
          className="max-w-xl flex-1"
          value={s.query}
          onChange={s.setQuery}
          placeholder="Filter: #dating #photoshop · #dogs && not #animals · #tattoo or #nyc · is:available"
        />
        <button
          className="rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700"
          title="Which way to read the trees ( r )"
          onClick={() => s.setDirection(s.direction === 'flow' ? 'goal' : 'flow')}
        >
          {s.direction === 'flow' ? 'Flow: starting points left' : 'Goal: end goals left'}
        </button>
        {s.isolateId && s.graph.notes.has(s.isolateId) && (
          <span className="flex items-center gap-1 rounded bg-sky-950 px-2 py-1 text-sky-200 ring-1 ring-sky-800">
            <button className="hover:underline" title="Go to the anchor note" onClick={() => s.jumpTo(s.isolateId!)}>
              Tree of “{s.graph.notes.get(s.isolateId)!.title || 'untitled'}”
            </button>
            <button className="text-sky-400 hover:text-white" title="Show all trees ( I )" onClick={() => s.setIsolate(null)}>
              ✕
            </button>
          </span>
        )}
        <button className="rounded bg-sky-800 px-2 py-1 hover:bg-sky-700" title="New note ( n )" onClick={() => void s.newNote()}>
          + Note
        </button>
        <div className="flex">
          <button
            className="rounded-l bg-zinc-800 px-2 py-1 hover:bg-zinc-700 disabled:opacity-40"
            disabled={!lastDone}
            title={lastDone ? `Undo: ${lastDone.label} ( u )` : 'Nothing to undo'}
            onClick={() => void s.undo()}
          >
            ↶
          </button>
          <button
            className="rounded-r border-l border-zinc-900 bg-zinc-800 px-2 py-1 hover:bg-zinc-700 disabled:opacity-40"
            disabled={!nextRedo}
            title={nextRedo ? `Redo: ${nextRedo.label} ( Ctrl+R )` : 'Nothing to redo'}
            onClick={() => void s.redo()}
          >
            ↷
          </button>
        </div>
        <div className="ml-auto flex items-center gap-3 text-xs text-zinc-400">
          <span>
            <kbd>.</kbd> completed: {s.showCompleted ? 'shown' : 'hidden'}
          </span>
          <button className="hover:text-zinc-200" onClick={() => s.openPalette({ kind: 'jump' })}>
            <kbd>Ctrl+K</kbd> search
          </button>
          <button className="hover:text-zinc-200" onClick={s.toggleHelp}>
            <kbd>?</kbd> keys
          </button>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={s.vimEditing} onChange={(e) => s.setVimEditing(e.target.checked)} />
            vim editing
          </label>
          <button
            className="hover:text-zinc-200"
            onClick={() => confirm('Replace everything with the dummy data?') && void s.resetToSeed()}
          >
            reset data
          </button>
        </div>
      </header>

      <main className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto">{s.tab === 'tree' ? <TreeView /> : <Inspector />}</div>
        {s.panelOpen && s.selectedId && <NoteEditor key={s.selectedId} id={s.selectedId} />}
      </main>

      {s.palette && <Palette />}
      {s.helpOpen && <HelpOverlay />}
      <BlockedDialog />
      <CycleDialog />
      <Toast />
    </div>
  )
}
