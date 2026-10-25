import { useStore } from '../store/store'
import { BINDINGS, type Binding } from './keymap'

const GROUPS: Binding['group'][] = ['Move', 'Notes', 'View', 'History']

const pretty = (keys: string) => keys.replace('<C-Z>', 'Ctrl+Shift+Z').replace(/<C-(.)>/, 'Ctrl+$1')

/** Key reference, generated from the keymap table. */
export function HelpOverlay() {
  const toggleHelp = useStore((s) => s.toggleHelp)
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60" onMouseDown={toggleHelp}>
      <div
        className="max-h-[85vh] w-[46rem] overflow-y-auto rounded-lg bg-zinc-900 p-5 text-sm ring-1 ring-zinc-700"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-base font-semibold">Keys</h2>
          <span className="text-xs text-zinc-500">
            Counts work on motions (<kbd>3j</kbd>, <kbd>2l</kbd>). <kbd>Esc</kbd> leaves a text field.
          </span>
        </div>
        <div className="grid grid-cols-2 gap-x-8 gap-y-4">
          {GROUPS.map((g) => (
            <section key={g}>
              <h3 className="mb-1 text-xs uppercase tracking-wide text-zinc-500">{g}</h3>
              <table className="w-full">
                <tbody>
                  {BINDINGS.filter((b) => b.group === g).map((b) => (
                    <tr key={b.keys}>
                      <td className="w-24 py-0.5 align-top">
                        <kbd>{pretty(b.keys)}</kbd>
                      </td>
                      <td className="py-0.5 text-zinc-300">{b.desc}</td>
                    </tr>
                  ))}
                  {g === 'View' && (
                    <tr>
                      <td className="py-0.5">
                        <kbd>Ctrl+K</kbd>
                      </td>
                      <td className="py-0.5 text-zinc-300">Search (works anywhere)</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
