import { useEffect, useRef } from 'react'
import { useStore, type Tab } from './store/store'
import { getView } from './store/view'
import { BlockedDialog, CycleDialog, DeleteDialog } from './ui/Dialogs'
import { GraphView } from './ui/GraphView'
import { HelpOverlay } from './ui/HelpOverlay'
import { HiddenMenu } from './ui/HiddenMenu'
import { activeBindings, createKeyHandler, keysFor, prettyKeys, token } from './ui/keymap'
import { NoteEditor } from './ui/NoteEditor'
import { Palette } from './ui/Palette'
import { QueryInput } from './ui/QueryInput'
import { QueryGuide } from './ui/QueryGuide'
import { SettingsOverlay } from './ui/SettingsOverlay'
import { TagBrowser } from './ui/TagBrowser'
import { Toast } from './ui/Toast'
import { TreeView } from './ui/TreeView'

const TABS: Tab[] = ['tree', 'search', 'tags', 'graph']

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
      // Already handled where it was typed (e.g. Ctrl+K moving through the editor's [[ suggestions).
      if (e.defaultPrevented) return
      // Global keys (the palette's) work even while typing.
      const t = token(e)
      const global = !st.settingsOpen && activeBindings(st.keyOverrides).find((b) => b.global && b.keys === t)
      if (global) {
        e.preventDefault()
        global.run(st, undefined)
        return
      }
      // Typing in a field, or a dialog is open: leave the keys alone.
      if (isEditable(e.target) || st.palette || st.pendingComplete || st.pendingCycle || st.pendingDelete || st.helpOpen || st.guideOpen || st.settingsOpen) return
      if (e.altKey) return
      if (handleKey(e)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The search tab's box takes the keyboard when the tab opens empty, and on `/`.
  const searchInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (s.tab === 'search' && (s.searchFocus || !s.searchQuery.trim())) searchInput.current?.focus()
  }, [s.tab, s.searchFocus, s.loaded])

  // `/` in the Tree tab focuses the filter box.
  const filterInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (s.filterFocus) filterInput.current?.focus()
  }, [s.filterFocus])

  /** Enter in a search box: hand the keyboard to the notes, landing on a shown one. */
  const leaveBox = (input: HTMLInputElement | null, query: string) => {
    input?.blur()
    const st = useStore.getState()
    if (query.trim()) st.setLastSearch(query)
    if (!st.selectedId || !getView(st).visible.has(st.selectedId)) st.nav('down')
  }

  if (!s.loaded) return <div className="p-6 text-zinc-500">Loading…</div>

  const { past, future } = s.history
  const markCount = Object.keys(s.marks).filter((id) => s.graph.notes.has(id)).length
  const lastDone = past[past.length - 1]
  const nextRedo = future[future.length - 1]
  /** A default key's current (maybe rebound) keys, for hints. */
  const key = (keys: string, tabs?: Tab[]) => prettyKeys(keysFor(s.keyOverrides, keys, tabs)) || 'unbound'

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center gap-3 border-b border-zinc-800 px-4 py-2 text-sm">
        <h1 className="font-semibold">treeMe</h1>
        <nav className="flex gap-1">
          {TABS.map((t, i) => (
            <button
              key={t}
              className={`rounded px-2 py-1 capitalize ${s.tab === t ? 'bg-zinc-800' : 'text-zinc-400 hover:bg-zinc-900'}`}
              title={`${key(`g${i + 1}`)} · ${key('gt')} / ${key('gT')} cycle tabs`}
              onClick={() => s.setTab(t)}
            >
              {t}
            </button>
          ))}
        </nav>
        {s.tab === 'tree' || s.tab === 'graph' ? (
          <QueryInput
            key="filter"
            ref={filterInput}
            tagHints
            className="max-w-xl flex-1"
            value={s.query}
            onChange={s.setQuery}
            placeholder="Filter ( / ): #dating #photoshop · #dogs && not #animals · #tattoo or #nyc · is:available"
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              leaveBox(filterInput.current, s.query)
            }}
          />
        ) : s.tab === 'search' ? (
          <QueryInput
            key="search"
            ref={searchInput}
            tagHints
            className="max-w-xl flex-1"
            value={s.searchQuery}
            onChange={s.setSearchQuery}
            placeholder="Search notes and tags… ( # for tags )"
            onKeyDown={(e) => {
              // Enter hands the keyboard to the results.
              if (e.key !== 'Enter') return
              e.preventDefault()
              leaveBox(searchInput.current, s.searchQuery)
            }}
          />
        ) : (
          <div className="flex-1" />
        )}
        {s.tab !== 'tags' && (
          <button className="text-xs text-zinc-400 hover:text-zinc-200" title="How to write searches" onClick={s.toggleGuide}>
            syntax
          </button>
        )}
        <button
          className={`rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700 ${s.tab === 'tags' ? 'hidden' : ''}`}
          title={`Which way to read the trees ( ${key('r', ['tree', 'search'])} )`}
          onClick={() => s.setDirection(s.direction === 'flow' ? 'goal' : 'flow')}
        >
          <kbd>{key('r', ['tree', 'search'])}</kbd> {s.direction === 'flow' ? 'Flow: starting points left' : 'Goal: end goals left'}
        </button>
        {s.tab !== 'tags' && s.isolateId && s.graph.notes.has(s.isolateId) && (
          <span className="flex items-center gap-1 rounded bg-sky-950 px-2 py-1 text-sky-200 ring-1 ring-sky-800">
            <button className="hover:underline" title="Go to the anchor note" onClick={() => s.jumpTo(s.isolateId!)}>
              Tree of “{s.graph.notes.get(s.isolateId)!.title || 'untitled'}”
            </button>
            <button className="text-sky-400 hover:text-white" title="Show all trees ( I )" onClick={() => s.setIsolate(null)}>
              ✕
            </button>
          </span>
        )}
        {s.tab !== 'tags' && s.focusId && s.graph.notes.has(s.focusId) && (
          <span className="flex items-center gap-1 rounded bg-emerald-950 px-2 py-1 text-emerald-200 ring-1 ring-emerald-800">
            <button
              className="hover:underline"
              title={`Go to the focused note · ${key('r', ['tree', 'search'])} flips which end is left`}
              onClick={() => s.jumpTo(s.focusId!)}
            >
              ⌖ Focus “{s.graph.notes.get(s.focusId)!.title || 'untitled'}”{s.focusOthers ? ' · other trees shown' : ''}
            </button>
            <button className="text-emerald-400 hover:text-white" title={`Show all ( ${key(s.focusOthers ? 'gf' : 'f', ['tree', 'search'])} on it )`} onClick={() => s.setFocus(null)}>
              ✕
            </button>
          </span>
        )}
        {s.tab !== 'tags' && s.surroundId && s.graph.notes.has(s.surroundId) && (
          <span className="flex items-center gap-1 rounded bg-violet-950 px-2 py-1 text-violet-200 ring-1 ring-violet-800">
            <button className="hover:underline" title="Go to the middle tree" onClick={() => s.jumpTo(s.surroundId!)}>
              ◎ Around “{s.graph.notes.get(s.surroundId)!.title || 'untitled'}”
            </button>
            <button className="text-violet-400 hover:text-white" title={`Back to the stack ( ${key('zs', ['tree', 'search'])} )`} onClick={() => s.setSurround(null)}>
              ✕
            </button>
          </span>
        )}
        {s.tab !== 'tags' && s.tempList.some((id) => s.graph.notes.has(id)) && (
          <HiddenMenu hint={`Hidden with ${key(' ', ['tree', 'search'])}; ${key('(', ['tree', 'search'])} / ${key(')', ['tree', 'search'])} bring back / hide again`} />
        )}
        {s.tab !== 'tags' && markCount > 0 && (
          <span className="flex items-center gap-2 rounded bg-amber-950/60 px-2 py-1 text-amber-200 ring-1 ring-amber-800">
            <span>★ {markCount} marked</span>
            <button className="hover:underline" title="( M )" onClick={s.toggleMarkedOnly}>
              {s.markedOnly ? 'show all' : 'show only these'}
            </button>
            <button className="text-amber-400 hover:text-white" title="Clear marks ( cm )" onClick={s.clearMarks}>
              ✕
            </button>
          </span>
        )}
        <button className="rounded bg-sky-800 px-2 py-1 hover:bg-sky-700" title={`New note ( ${key('gn')} )`} onClick={() => void s.newNote()}>
          + Note
        </button>
        <div className="flex">
          <button
            className="rounded-l bg-zinc-800 px-2 py-1 hover:bg-zinc-700 disabled:opacity-40"
            disabled={!lastDone}
            title={lastDone ? `Undo: ${lastDone.label} ( ${key('u')} )` : 'Nothing to undo'}
            onClick={() => void s.undo()}
          >
            ↶
          </button>
          <button
            className="rounded-r border-l border-zinc-900 bg-zinc-800 px-2 py-1 hover:bg-zinc-700 disabled:opacity-40"
            disabled={!nextRedo}
            title={nextRedo ? `Redo: ${nextRedo.label} ( ${key('<C-r>')} )` : 'Nothing to redo'}
            onClick={() => void s.redo()}
          >
            ↷
          </button>
        </div>
        <div className="ml-auto flex items-center gap-3 text-xs text-zinc-400">
          <span>
            <kbd>{key('.')}</kbd> completed: {s.showCompleted ? 'shown' : 'hidden'}
          </span>
          <button className="hover:text-zinc-200" onClick={() => s.openPalette({ kind: 'jump' })}>
            <kbd>{key('<C-k>')}</kbd> search
          </button>
          <button className="hover:text-zinc-200" onClick={s.toggleHelp}>
            <kbd>{key('?')}</kbd> keys
          </button>
          <button className="hover:text-zinc-200" onClick={s.toggleSettings} title="Change any key">
            <kbd>{key(',')}</kbd> settings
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
        <div className="min-w-0 flex-1 overflow-auto">
          {s.tab === 'tags' ? (
            <TagBrowser />
          ) : s.tab === 'graph' ? (
            <GraphView />
          ) : (
            <div className="relative h-full">
              <TreeView />
            </div>
          )}
        </div>
        {s.panelOpen && s.selectedId && <NoteEditor key={s.selectedId} id={s.selectedId} />}
      </main>

      {s.palette && <Palette />}
      {s.helpOpen && <HelpOverlay />}
      {s.guideOpen && <QueryGuide />}
      {s.settingsOpen && <SettingsOverlay />}
      <BlockedDialog />
      <CycleDialog />
      <DeleteDialog />
      <Toast />
    </div>
  )
}
