import { useRef, useState } from 'react'
import { useStore } from '../store/store'
import { useOverlayKeys } from './overlayKeys'

interface Example {
  query: string
  what: string
}

const SECTIONS: { title: string; examples: Example[] }[] = [
  {
    title: 'Words and tags',
    examples: [
      { query: 'money', what: 'Words match titles, todos, notes and tag names, so this finds #money notes too' },
      { query: '"knife skills"', what: 'Quotes keep a phrase together' },
      { query: '#photoshop', what: 'Notes with the tag, inherited from a goal, or a tag nested under it' },
      { query: '#skills', what: 'Everything under #skills: #photoshop and #cooking notes as well' },
      { query: '#jpan', what: 'Close is enough: a name that isn’t exact finds the nearest tags (here #japan); the box shows how it was read' },
    ],
  },
  {
    title: 'Combining',
    examples: [
      { query: '#tattoo save', what: 'AND: a space, && or and' },
      { query: '#photoshop or #cooking', what: 'OR: or, ||' },
      { query: '#dogs && not #animals', what: 'NOT: not, ! or a leading -' },
      { query: '(#nyc or #tattoo) -#money', what: 'Parentheses group terms' },
    ],
  },
  {
    title: 'Status',
    examples: [
      { query: 'is:available', what: 'Open notes whose dependencies are done: what you can do now' },
      { query: 'is:blocked', what: 'Open notes still waiting on something' },
      { query: 'is:done', what: 'Completed notes (press . to show completed notes)' },
      { query: 'is:exception', what: 'Completed without their dependencies' },
      { query: 'is:available #projects', what: 'Mix status with anything else' },
    ],
  },
]

/** How to write searches. Clicking an example runs it in the current tab. */
export function QueryGuide() {
  const s = useStore()
  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  useOverlayKeys(scroller, search, s.toggleGuide)

  const run = (q: string) => {
    if (s.tab === 'search') s.setSearchQuery(q)
    else s.setQuery(q)
    s.toggleGuide()
  }
  const f = text.trim().toLowerCase()
  const sections = SECTIONS.map((sec) => ({
    ...sec,
    examples: sec.examples.filter((e) => !f || e.query.toLowerCase().includes(f) || e.what.toLowerCase().includes(f)),
  })).filter((sec) => sec.examples.length)

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60" onMouseDown={s.toggleGuide}>
      <div className="flex max-h-[85vh] w-[44rem] flex-col rounded-lg bg-zinc-900 text-sm ring-1 ring-zinc-700" onMouseDown={(e) => e.stopPropagation()}>
        <div className="space-y-2 border-b border-zinc-800 p-4 pb-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold">Writing searches</h2>
            <span className="text-xs text-zinc-500">
              Click an example to run it · <kbd>j</kbd>/<kbd>k</kbd> scroll · <kbd>Esc</kbd> close
            </span>
          </div>
          <input
            ref={search}
            className="w-full rounded bg-zinc-950 px-3 py-1.5 outline-none ring-1 ring-zinc-700 focus:ring-sky-500"
            placeholder="Filter examples… ( / )"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div ref={scroller} className="min-h-0 space-y-4 overflow-y-auto p-4 pt-3">
          {sections.map((sec) => (
            <section key={sec.title}>
              <h3 className="mb-1 text-xs uppercase tracking-wide text-zinc-500">{sec.title}</h3>
              <ul className="space-y-1">
                {sec.examples.map((e) => (
                  <li key={e.query} className="flex items-baseline gap-3">
                    <button
                      className="shrink-0 rounded bg-zinc-950 px-2 py-0.5 font-mono text-xs text-sky-300 ring-1 ring-zinc-800 hover:ring-sky-600"
                      onClick={() => run(e.query)}
                    >
                      {e.query}
                    </button>
                    <span className="text-zinc-400">{e.what}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="text-xs text-zinc-500">
            Type <kbd>#</kbd> in any search box for a list of tags. The Tree tab filters everything; the Search tab starts empty and shows
            only what you search for.
          </p>
        </div>
      </div>
    </div>
  )
}
