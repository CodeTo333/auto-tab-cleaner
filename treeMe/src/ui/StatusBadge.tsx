import type { Availability } from '../core'

const STYLE: Record<Availability, string> = {
  done: 'bg-emerald-900 text-emerald-200',
  available: 'bg-sky-900 text-sky-200',
  blocked: 'bg-zinc-800 text-zinc-400',
}

export function StatusBadge({ kind }: { kind: Availability }) {
  return <span className={`shrink-0 rounded px-1.5 text-xs ${STYLE[kind]}`}>{kind}</span>
}
