import { useEffect, useRef, type RefObject } from 'react'

const LINE = 60

/**
 * Keys for a scrollable overlay (help, search guide), caught before the tree's
 * keymap: j/k scroll, Ctrl+D/U half a page, gg/G ends, / focuses the search box,
 * Esc/q close. In the search box, Esc or Enter hand the keys back.
 */
export function useOverlayKeys(scroller: RefObject<HTMLElement>, search: RefObject<HTMLInputElement>, close: () => void, closeKeys: string[] = []) {
  const pendingG = useRef(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      e.stopPropagation()
      const box = scroller.current
      if (e.target === search.current) {
        if (e.key === 'Escape' || e.key === 'Enter') {
          e.preventDefault()
          search.current?.blur()
        }
        return
      }
      const g = pendingG.current
      pendingG.current = false
      const by = (dy: number) => box?.scrollBy({ top: dy })
      const half = (box?.clientHeight ?? 400) / 2
      let handled = true
      if (e.ctrlKey && e.key === 'd') by(half)
      else if (e.ctrlKey && e.key === 'u') by(-half)
      else if (e.ctrlKey || e.metaKey || e.altKey) handled = false
      else if (e.key === 'j' || e.key === 'ArrowDown') by(LINE)
      else if (e.key === 'k' || e.key === 'ArrowUp') by(-LINE)
      else if (e.key === 'G') box?.scrollTo({ top: box.scrollHeight })
      else if (e.key === 'g') g ? box?.scrollTo({ top: 0 }) : (pendingG.current = true)
      else if (e.key === '/') search.current?.focus()
      else if (e.key === 'Escape' || e.key === 'q' || closeKeys.includes(e.key)) close()
      else handled = false
      if (handled) e.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [close])
}
