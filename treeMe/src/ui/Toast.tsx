import { useEffect, useState } from 'react'
import { useStore } from '../store/store'

const SHOW_MS = 3500

/** Short status line at the bottom (completions, undo/redo). */
export function Toast() {
  const toast = useStore((s) => s.toast)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!toast) return
    setVisible(true)
    const t = setTimeout(() => setVisible(false), SHOW_MS)
    return () => clearTimeout(t)
  }, [toast])

  if (!toast || !visible) return null
  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded bg-zinc-800 px-4 py-2 text-sm text-zinc-100 shadow-lg ring-1 ring-zinc-700">
      {toast.text}
    </div>
  )
}
