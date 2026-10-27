import { useEffect, useRef, useState } from 'react'
import type { LayoutVersion, TagMatch } from '../core'
import { DEFAULT_AVAILABLE_BADGE, DEFAULT_LINK_COLORS, useStore, type SoftLeafLook, type Tab } from '../store/store'
import { allBindings, keyProblems, prettyKeys, SEQUENCE_TIMEOUT, TAB_ORDER, token, type ActiveBinding, type Binding } from './keymap'

const GROUPS: Binding['group'][] = ['Move', 'Notes', 'View', 'History', 'Search', 'Tags', 'Graph']
const TAB_NAMES: Record<Tab, string> = { tree: 'Tree', search: 'Search', tags: 'Tags', graph: 'Graph' }

/** Every way trees have been drawn, oldest first; the user picks one. */
const LAYOUTS: { v: LayoutVersion; name: string; desc: string }[] = [
  { v: 1, name: 'Original', desc: 'Links go straight from card to card, so a link that skips a column can pass behind a card there.' },
  {
    v: 2,
    name: 'Links around cards',
    desc: 'Links that skip columns run through the gaps between rows, never through a card. Cards keep v1’s order and spots, moving down only when a gap needs more room.',
  },
  {
    v: 3,
    name: 'Leaves on the outside',
    desc: 'As v2, and leaf notes (nothing to their right) move to the top or bottom of their column, never between lines that go on.',
  },
  {
    v: 3.1,
    name: 'Compact',
    desc: 'As v3, but cards move up or down toward the notes they link to and columns pack tight, so nothing floats far from the rest (a leaf sits right by the note it links to).',
  },
  {
    v: 4,
    name: 'Straight long links',
    desc: 'As v3, but a link that skips columns gets its own row in each column it passes, lined up with the notes at both ends, so it runs straight across instead of weaving through gaps.',
  },
]

/** How forgiving #tag is in the filter, search and palette. */
const TAG_MATCHES: { v: TagMatch; name: string; desc: string }[] = [
  { v: 'exact', name: 'Exact', desc: 'Only a tag with exactly that name: #jpan finds nothing.' },
  {
    v: 'standard',
    name: 'Standard',
    desc: 'An exact name wins; else tags starting with it, else containing it, else a typo or two (#jpan → #japan), or its letters in order when most of the name is typed (#phtshp → #photoshop).',
  },
  {
    v: 'loose',
    name: 'Loose',
    desc: 'As standard, but letters in order count from just 2 letters (#jp → #japan, #ps → #photoshop) and longer names allow 3 typos. Finds more, sometimes tags you didn’t mean; the box shows how each #word was read.',
  },
]

const where = (b: Binding) => (b.tabs && b.tabs.length < TAB_ORDER.length ? b.tabs.map((t) => TAB_NAMES[t]).join(', ') : '')

/**
 * Settings: rebind every key. j/k pick a row, Enter records new keys (typed one
 * after another; they're saved after a short pause or on Enter), x unbinds,
 * r puts back the default. Rebinds live in this browser.
 */
export function SettingsOverlay() {
  const s = useStore()
  const all = allBindings(s.keyOverrides)
  const [text, setText] = useState('')
  const [cursor, setCursor] = useState(0)
  const [recording, setRecording] = useState<string | null>(null)
  const [buffer, setBuffer] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  const q = text.trim().toLowerCase()
  const rows = GROUPS.flatMap((g) =>
    all.filter(
      (b) =>
        b.group === g &&
        (!q || b.desc.toLowerCase().includes(q) || prettyKeys(b.keys).toLowerCase().includes(q) || g.toLowerCase().includes(q)),
    ),
  )
  const at = Math.min(cursor, rows.length - 1)
  const current = rows[at] as ActiveBinding | undefined

  const save = (b: ActiveBinding, keys: string) => s.setKey(b.id, keys === b.defaultKeys ? null : keys)

  // The keys typed so far while recording; saved after a pause.
  const live = useRef({ buffer: '', timer: undefined as ReturnType<typeof setTimeout> | undefined })
  const stopRecording = () => {
    clearTimeout(live.current.timer)
    live.current.buffer = ''
    setBuffer('')
    setRecording(null)
  }
  const startRecording = (b: ActiveBinding) => {
    stopRecording()
    setRecording(b.id)
  }

  const state = useRef({ rows, current, recording, pendingG: false })
  state.current = { ...state.current, rows, current, recording }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = token(e)
      if (!t || e.altKey) return
      e.stopPropagation()
      const { rows, current, recording } = state.current

      // The layout dropdown and colour pickers keep their own keys; Esc closes Settings.
      if ((e.target instanceof HTMLSelectElement || (e.target instanceof HTMLInputElement && e.target.type === 'color')) && t !== 'Escape') return

      // In the search box, keys type; Esc / Enter hand them back to the list.
      if (e.target === search.current && !recording) {
        if (t === 'Escape' || t === 'Enter') {
          e.preventDefault()
          search.current?.blur()
          setCursor(0)
        }
        return
      }
      e.preventDefault()

      if (recording) {
        const b = all.find((x) => x.id === recording)!
        const keys = live.current.buffer
        if (!keys && t === 'Escape') return stopRecording()
        if (keys && t === 'Enter') {
          save(b, keys)
          return stopRecording()
        }
        live.current.buffer = keys + t
        setBuffer(live.current.buffer)
        clearTimeout(live.current.timer)
        live.current.timer = setTimeout(() => {
          save(b, live.current.buffer)
          stopRecording()
        }, SEQUENCE_TIMEOUT)
        return
      }

      const g = state.current.pendingG
      state.current.pendingG = false
      const move = (i: number) => setCursor(Math.max(0, Math.min(rows.length - 1, i)))
      const i = current ? rows.indexOf(current) : 0
      if (t === 'j' || t === 'ArrowDown') move(i + 1)
      else if (t === 'k' || t === 'ArrowUp') move(i - 1)
      else if (t === '<C-d>') move(i + 10)
      else if (t === '<C-u>') move(i - 10)
      else if (t === 'G') move(rows.length - 1)
      else if (t === 'g') g ? move(0) : (state.current.pendingG = true)
      else if (t === '/') search.current?.focus()
      else if ((t === 'Enter' || t === 'c') && current) startRecording(current)
      else if (t === 'x' && current) s.setKey(current.id, '')
      else if (t === 'r' && current) s.setKey(current.id, null)
      else if (t === 'v') s.setVisualNav(!useStore.getState().visualNav)
      else if (t === 'V') s.setScreenNav(!useStore.getState().screenNav)
      else if (t === 'h') s.setHoverLinks(!useStore.getState().hoverLinks)
      else if (t === 'u') s.setUnhideStays(!useStore.getState().unhideStays)
      else if (t === 'e') s.setSoftLeaves(!useStore.getState().softLeaves)
      else if (t === 'a') s.setAvailableBadge({ on: !useStore.getState().availableBadge.on })
      else if (t === 't') s.setTagMatch(TAG_MATCHES[(TAG_MATCHES.findIndex((x) => x.v === useStore.getState().tagMatch) + 1) % TAG_MATCHES.length].v)
      else if (t === 'l') s.setLayoutVersion(LAYOUTS[(LAYOUTS.findIndex((x) => x.v === useStore.getState().layoutVersion) + 1) % LAYOUTS.length].v)
      else if (t === 'Escape' || t === 'q' || t === ',') s.toggleSettings()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      clearTimeout(live.current.timer)
    }
  }, [all])

  // not on open, so the settings at the top stay in view until you pick a key
  const shown = useRef({ at, text })
  useEffect(() => {
    if (shown.current.at === at && shown.current.text === text) return
    shown.current = { at, text }
    scroller.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [at, text])

  const changed = all.filter((b) => b.keys !== b.defaultKeys).length

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60" onMouseDown={s.toggleSettings}>
      <div className="flex max-h-[85vh] w-[52rem] flex-col rounded-lg bg-zinc-900 text-sm ring-1 ring-zinc-700" onMouseDown={(e) => e.stopPropagation()}>
        <div className="border-b border-zinc-800 p-4 pb-3">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-base font-semibold">Settings</h2>
            <span className="text-xs text-zinc-500">
              <kbd>j</kbd>/<kbd>k</kbd> pick · <kbd>Enter</kbd> rebind · <kbd>x</kbd> unbind · <kbd>r</kbd> default · <kbd>v</kbd>/<kbd>V</kbd> navigation · <kbd>l</kbd> layout · <kbd>t</kbd> tag matching · <kbd>e</kbd> leaves · <kbd>a</kbd> available badge · <kbd>h</kbd> cursor links · <kbd>u</kbd> ( keeps cursor · <kbd>/</kbd> search · <kbd>Esc</kbd> close
            </span>
          </div>
        </div>
        <div ref={scroller} className="min-h-0 space-y-2 overflow-y-auto p-4 pt-3">
          <label className="flex cursor-pointer items-start gap-2 rounded bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800">
            <input type="checkbox" className="mt-1" checked={s.visualNav} onChange={(e) => s.setVisualNav(e.target.checked)} />
            <span>
              <span className="text-zinc-200">Navigate between trees by what’s on screen</span> <kbd>v</kbd>
              <span className="block text-xs text-zinc-500">
                Inside a tree, keys work as usual. Stepping off a tree’s edge with h/j/k/l goes to the nearest card that way on screen,
                dragged cards included. Always on while <kbd>zs</kbd> rings the trees; this makes it the default everywhere.
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 rounded bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800">
            <input type="checkbox" className="mt-1" checked={s.screenNav} onChange={(e) => s.setScreenNav(e.target.checked)} />
            <span>
              <span className="text-zinc-200">Always navigate by what’s on screen, inside trees too</span> <kbd>V</kbd>
              <span className="block text-xs text-zinc-500">
                h/j/k/l always go to the nearest card that way on screen, whichever tree it’s in, dragged cards included, instead of
                following columns and links; gg / G go to the top / bottom of that column on screen, across trees. Other motions (H/L,
                gj / gk, …) work as usual. Takes over from the setting above while on.
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 rounded bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800">
            <input type="checkbox" className="mt-1" checked={s.hoverLinks} onChange={(e) => s.setHoverLinks(e.target.checked)} />
            <span>
              <span className="text-zinc-200">Highlight the cursor’s links</span> <kbd>h</kbd>
              <span className="block text-xs text-zinc-500">
                The card you’re on (moved to with h/j/k/l, gg, G, …) lights up its links: one colour for links coming into it (blue by default), another for links
                going out (green). Other links fade.
              </span>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded bg-zinc-950 px-3 py-2 pl-9 text-xs text-zinc-400 ring-1 ring-zinc-800">
            <span className="text-zinc-200">Cursor link colours</span>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="color" className="h-5 w-7 cursor-pointer bg-transparent" value={s.linkColors.in} onChange={(e) => s.setLinkColors({ in: e.target.value })} />
              into the card
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="color" className="h-5 w-7 cursor-pointer bg-transparent" value={s.linkColors.out} onChange={(e) => s.setLinkColors({ out: e.target.value })} />
              out of it
            </label>
            <button
              className="text-zinc-500 hover:text-sky-300 disabled:opacity-40"
              disabled={s.linkColors.in === DEFAULT_LINK_COLORS.in && s.linkColors.out === DEFAULT_LINK_COLORS.out}
              onClick={() => s.setLinkColors(null)}
            >
              ↺ defaults
            </button>
          </div>
          <label className="flex cursor-pointer items-start gap-2 rounded bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800">
            <input type="checkbox" className="mt-1" checked={s.unhideStays} onChange={(e) => s.setUnhideStays(e.target.checked)} />
            <span>
              <span className="text-zinc-200">
                <kbd>(</kbd> keeps the cursor where it is
              </span>{' '}
              <kbd>u</kbd>
              <span className="block text-xs text-zinc-500">
                Showing a note hidden with Space again leaves the cursor on the card you’re on, instead of jumping to the note that came back.
              </span>
            </span>
          </label>
          <div className="flex items-start gap-3 rounded bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800">
            <label className="shrink-0 pt-0.5 text-zinc-200" htmlFor="layout-version">
              Tree layout <kbd>l</kbd>
            </label>
            <div className="min-w-0 flex-1">
              <select
                id="layout-version"
                className="w-full rounded bg-zinc-900 px-2 py-1 outline-none ring-1 ring-zinc-700 focus:ring-sky-500"
                value={s.layoutVersion}
                onChange={(e) => s.setLayoutVersion(Number(e.target.value) as LayoutVersion)}
              >
                {LAYOUTS.map((l) => (
                  <option key={l.v} value={l.v}>
                    v{l.v} · {l.name}
                    {l === LAYOUTS[LAYOUTS.length - 1] ? ' (newest)' : ''}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-zinc-500">{LAYOUTS.find((l) => l.v === s.layoutVersion)!.desc}</span>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800">
            <label className="shrink-0 pt-0.5 text-zinc-200" htmlFor="tag-match">
              Tag matching <kbd>t</kbd>
            </label>
            <div className="min-w-0 flex-1">
              <select
                id="tag-match"
                className="w-full rounded bg-zinc-900 px-2 py-1 outline-none ring-1 ring-zinc-700 focus:ring-sky-500"
                value={s.tagMatch}
                onChange={(e) => s.setTagMatch(e.target.value as TagMatch)}
              >
                {TAG_MATCHES.map((m) => (
                  <option key={m.v} value={m.v}>
                    {m.name}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-zinc-500">{TAG_MATCHES.find((m) => m.v === s.tagMatch)!.desc}</span>
            </div>
          </div>
          <label className="flex cursor-pointer items-start gap-2 rounded bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800">
            <input type="checkbox" className="mt-1" checked={s.softLeaves} onChange={(e) => s.setSoftLeaves(e.target.checked)} />
            <span>
              <span className="text-zinc-200">Count notes with nothing left before them as leaves</span> <kbd>e</kbd>
              <span className="block text-xs text-zinc-500">
                For <kbd>[</kbd> / <kbd>]</kbd>: a note whose links on are all dashed and only pass through completed (hidden) notes counts as a
                leaf, e.g. Pass JLPT N4, whose dashed link to Learn 300 kanji runs through the finished N5. Off: only notes with no links on.
              </span>
            </span>
          </label>
          <div className={`flex items-start gap-3 rounded bg-zinc-950 px-3 py-2 ring-1 ring-zinc-800 ${s.softLeaves ? 'opacity-50' : ''}`}>
            <label className="shrink-0 pt-0.5 text-zinc-200" htmlFor="soft-leaf-look">
              Available but not a leaf
            </label>
            <div className="min-w-0 flex-1">
              <select
                id="soft-leaf-look"
                className="w-full rounded bg-zinc-900 px-2 py-1 outline-none ring-1 ring-zinc-700 focus:ring-sky-500 disabled:cursor-not-allowed"
                value={s.softLeafLook}
                disabled={s.softLeaves}
                onChange={(e) => s.setSoftLeafLook(e.target.value as SoftLeafLook)}
              >
                <option value="dashed">Dashed blue border</option>
                <option value="plain">No blue border</option>
                <option value="same">Blue border like other available notes</option>
              </select>
              <span className="mt-1 block text-xs text-zinc-500">
                {s.softLeaves
                  ? 'Only used while the setting above is off: those notes are leaves now, so they look like any available note.'
                  : 'How notes like Pass JLPT N4 look while they don’t count as leaves, so they stand apart from the leaves [ / ] go to.'}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded bg-zinc-950 px-3 py-2 text-xs text-zinc-400 ring-1 ring-zinc-800">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={s.availableBadge.on} onChange={(e) => s.setAvailableBadge({ on: e.target.checked })} />
              <span className="text-sm text-zinc-200">“available” badge</span> <kbd>a</kbd>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="color" className="h-5 w-7 cursor-pointer bg-transparent" value={s.availableBadge.color} onChange={(e) => s.setAvailableBadge({ color: e.target.value })} />
              colour
            </label>
            <span
              className="rounded border px-1 text-[10px] leading-4"
              style={{ color: s.availableBadge.color, borderColor: s.availableBadge.color, backgroundColor: `${s.availableBadge.color}1f` }}
            >
              available
            </span>
            <button
              className="text-zinc-500 hover:text-sky-300 disabled:opacity-40"
              disabled={s.availableBadge.color === DEFAULT_AVAILABLE_BADGE.color}
              onClick={() => s.setAvailableBadge({ color: DEFAULT_AVAILABLE_BADGE.color })}
            >
              ↺ default
            </button>
            <span className="basis-full text-zinc-500">On every card you can do now (everything it depends on is done).</span>
          </div>
          <div className="sticky -top-3 z-10 space-y-2 bg-zinc-900 pb-2 pt-3">
          <h3 className="text-xs uppercase tracking-wide text-zinc-500">Keys</h3>
          <div className="flex gap-2">
            <input
              ref={search}
              className="flex-1 rounded bg-zinc-950 px-3 py-1.5 outline-none ring-1 ring-zinc-700 focus:ring-sky-500"
              placeholder="Search keys… ( / )"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button
              className="rounded bg-zinc-800 px-3 py-1 text-xs hover:bg-zinc-700 disabled:opacity-40"
              disabled={!changed}
              onClick={() => confirm('Put every key back to its default?') && s.resetKeys()}
            >
              Reset all{changed ? ` (${changed} changed)` : ''}
            </button>
          </div>
          </div>
          <p className="text-xs text-zinc-500">
            To rebind, press the new keys one after another (a sequence like <kbd>gx</kbd> works); they’re saved after a pause or on{' '}
            <kbd>Enter</kbd>. <kbd>Esc</kbd> before any key cancels. Keys inside lists and dialogs (Ctrl+J/K, j/k in help) stay fixed.
          </p>
          {rows.length === 0 && <div className="text-zinc-500">No keys match “{text}”.</div>}
          {GROUPS.filter((g) => rows.some((r) => r.group === g)).map((g) => (
            <section key={g} className="mb-3">
              <h3 className="mb-1 mt-2 text-xs uppercase tracking-wide text-zinc-500">{g}</h3>
              {rows
                .filter((r) => r.group === g)
                .map((b) => {
                  const active = b === current
                  const problems = keyProblems(b, all)
                  const isRecording = recording === b.id
                  return (
                    <div
                      key={b.id}
                      data-active={active || undefined}
                      className={`flex scroll-mt-24 items-start gap-3 rounded px-2 py-1 ${active ? 'bg-zinc-800 ring-1 ring-sky-600' : ''}`}
                      onMouseDown={() => setCursor(rows.indexOf(b))}
                    >
                      <button
                        className={`w-36 shrink-0 rounded px-2 py-0.5 text-left font-mono text-xs ring-1 ${
                          isRecording ? 'animate-pulse bg-sky-950 ring-sky-400' : 'bg-zinc-950 ring-zinc-700 hover:ring-zinc-500'
                        }`}
                        title="Click, then press the new keys"
                        onClick={() => startRecording(b)}
                      >
                        {isRecording ? (buffer ? prettyKeys(buffer) : 'press keys…') : b.keys ? prettyKeys(b.keys) : <span className="text-zinc-500">unbound</span>}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="text-zinc-200">
                          {b.desc}
                          {where(b) && <span className="ml-2 text-xs text-zinc-500">{where(b)} tab</span>}
                        </div>
                        {problems.map((p) => (
                          <div key={p} className="text-xs text-amber-400">
                            ⚠ {p}
                          </div>
                        ))}
                      </div>
                      {b.keys !== b.defaultKeys && (
                        <button className="shrink-0 text-xs text-zinc-400 hover:text-sky-300" title="Back to the default ( r )" onClick={() => s.setKey(b.id, null)}>
                          ↺ {prettyKeys(b.defaultKeys)}
                        </button>
                      )}
                      {b.keys && (
                        <button className="shrink-0 text-xs text-zinc-500 hover:text-red-300" title="Unbind ( x )" onClick={() => s.setKey(b.id, '')}>
                          ✕
                        </button>
                      )}
                    </div>
                  )
                })}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
