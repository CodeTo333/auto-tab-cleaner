import { useEffect } from 'react'
import { useStore } from './store/store'
import { Inspector } from './ui/Inspector'

export default function App() {
  const loaded = useStore((s) => s.loaded)
  const load = useStore((s) => s.load)

  useEffect(() => {
    void load()
  }, [load])

  if (!loaded) return <div className="p-6 text-zinc-500">Loading…</div>
  return <Inspector />
}
