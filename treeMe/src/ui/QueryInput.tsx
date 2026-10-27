import { forwardRef, useImperativeHandle, useRef, useState, type KeyboardEvent } from 'react'
import { applyTagSuggestion, looseTagMatches, tagSuggestions, type TagSuggestions } from '../core'
import { useStore } from '../store/store'

interface Props {
  value: string
  onChange: (value: string) => void
  /** Called for keys the tag dropdown doesn't consume. */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
  placeholder?: string
  autoFocus?: boolean
  className?: string
  /** Show which tags a `#word` that isn't an exact tag name was read as (#jpan → #japan). */
  tagHints?: boolean
}

const MAX_ITEMS = 8

/** Text input with `#tag` autocomplete. */
export const QueryInput = forwardRef<HTMLInputElement, Props>(function QueryInput(
  { value, onChange, onKeyDown, placeholder, autoFocus, className, tagHints },
  ref,
) {
  const tagIndex = useStore((s) => s.tagIndex)
  const tagMatch = useStore((s) => s.tagMatch)
  const input = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => input.current!)
  const [suggest, setSuggest] = useState<TagSuggestions | null>(null)
  const [active, setActive] = useState(0)
  const loose = tagHints ? looseTagMatches(value, tagIndex, tagMatch) : []
  const hint = loose
    .map(({ typed, tags }) => (tags.length ? `#${typed} → ${tags.map((t) => `#${t.name}`).join(' ')}` : `no tag like #${typed}`))
    .join(' · ')

  const refresh = (text: string, caret: number) => {
    const s = tagSuggestions(text, caret, tagIndex, tagMatch)
    // Nothing to offer once the tag is typed out in full.
    const done = s?.items.length === 1 && s.items[0].tag.name === s.partial
    setSuggest(s && s.items.length && !done ? { ...s, items: s.items.slice(0, MAX_ITEMS) } : null)
    setActive(0)
  }

  const accept = (i: number) => {
    if (!suggest) return
    const { value: next, caret } = applyTagSuggestion(value, suggest.range, suggest.items[i].tag)
    onChange(next)
    setSuggest(null)
    requestAnimationFrame(() => input.current?.setSelectionRange(caret, caret))
  }

  const handleKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (suggest) {
      const n = suggest.items.length
      const down = e.key === 'ArrowDown' || (e.ctrlKey && (e.key === 'n' || e.key === 'j'))
      const up = e.key === 'ArrowUp' || (e.ctrlKey && (e.key === 'p' || e.key === 'k'))
      if (down || up) {
        e.preventDefault()
        e.stopPropagation() // Ctrl+K here moves up rather than opening search
        setActive((a) => (a + (down ? 1 : n - 1)) % n)
        return
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault()
        accept(active)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setSuggest(null)
        return
      }
    }
    onKeyDown?.(e)
    // Escape hands the keyboard back to vim navigation.
    if (e.key === 'Escape' && !e.defaultPrevented) input.current?.blur()
  }

  return (
    <div className={`relative ${className ?? ''}`}>
      <input
        ref={input}
        autoFocus={autoFocus}
        className="w-full rounded bg-zinc-900 px-3 py-1.5 outline-none ring-1 ring-zinc-700 focus:ring-sky-500"
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          refresh(e.target.value, e.target.selectionStart ?? e.target.value.length)
        }}
        onKeyDown={handleKey}
        onClick={(e) => refresh(value, e.currentTarget.selectionStart ?? value.length)}
        onBlur={() => setSuggest(null)}
        style={hint ? { paddingRight: `${Math.min(hint.length, 40) * 0.42 + 1.5}rem` } : undefined}
      />
      {hint && (
        <span
          className={`pointer-events-none absolute right-2 top-1/2 max-w-[60%] -translate-y-1/2 truncate rounded px-1.5 text-xs ${
            loose.some((x) => !x.tags.length) ? 'bg-amber-950/60 text-amber-300' : 'bg-zinc-800 text-zinc-400'
          }`}
          title={hint}
        >
          {hint}
        </span>
      )}
      {suggest && (
        <ul className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded bg-zinc-900 py-1 text-sm shadow-lg ring-1 ring-zinc-700">
          {suggest.items.map((item, i) => (
            <li
              key={item.tag.id}
              className={`flex cursor-pointer justify-between px-3 py-1 ${i === active ? 'bg-sky-900' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault()
                accept(i)
              }}
            >
              <span>#{item.tag.name}</span>
              <span className="text-xs text-zinc-500">{item.path}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
})
