import { useRef, useState } from 'react'
import { useStore } from '../store/store'
import { BINDINGS, type Binding } from './keymap'
import { useOverlayKeys } from './overlayKeys'

const GROUPS: Binding['group'][] = ['Move', 'Notes', 'View', 'History', 'Search', 'Tags']

const pretty = (keys: string) => keys.replace('<C-Z>', 'Ctrl+Shift+Z').replace(/<C-(.)>/, 'Ctrl+$1')

/** Extra rows that aren't keymap bindings. */
const EXTRAS: (Pick<Binding, 'group' | 'desc'> & { keys: string })[] = [
  { keys: 'Ctrl+K', desc: 'Search notes (works anywhere; Ctrl+J/K move in the list)', group: 'View' },
]

/** Key reference, generated from the keymap table. j/k scroll, / searches. */
export function HelpOverlay() {
  const toggleHelp = useStore((s) => s.toggleHelp)
  const scroller = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  useOverlayKeys(scroller, search, toggleHelp, ['?'])

  const q = text.trim().toLowerCase()
  const rows = [...BINDINGS.map((b) => ({ keys: pretty(b.keys), desc: b.desc, group: b.group })), ...EXTRAS].filter(
    (r) => !q || r.keys.toLowerCase().includes(q) || r.desc.toLowerCase().includes(q) || r.group.toLowerCase().includes(q),
  )

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60" onMouseDown={toggleHelp}>
      <div className="flex max-h-[85vh] w-[46rem] flex-col rounded-lg bg-zinc-900 text-sm ring-1 ring-zinc-700" onMouseDown={(e) => e.stopPropagation()}>
        <div className="space-y-2 border-b border-zinc-800 p-4 pb-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold">Keys</h2>
            <span className="text-xs text-zinc-500">
              <kbd>j</kbd>/<kbd>k</kbd> scroll · <kbd>/</kbd> search · <kbd>Esc</kbd> close · counts work on motions (<kbd>3j</kbd>)
            </span>
          </div>
          <input
            ref={search}
            className="w-full rounded bg-zinc-950 px-3 py-1.5 outline-none ring-1 ring-zinc-700 focus:ring-sky-500"
            placeholder="Search keys… ( / )"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div ref={scroller} className="min-h-0 overflow-y-auto p-4 pt-3">
          {rows.length === 0 && <div className="text-zinc-500">No keys match “{text}”.</div>}
          <div className="grid grid-cols-2 gap-x-8 gap-y-4">
            {GROUPS.filter((g) => rows.some((r) => r.group === g)).map((g) => (
              <section key={g}>
                <h3 className="mb-1 text-xs uppercase tracking-wide text-zinc-500">{g}</h3>
                <table className="w-full">
                  <tbody>
                    {rows
                      .filter((r) => r.group === g)
                      .map((r) => (
                        <tr key={r.keys + r.desc}>
                          <td className="w-24 py-0.5 align-top">
                            <kbd>{r.keys}</kbd>
                          </td>
                          <td className="py-0.5 text-zinc-300">{r.desc}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
