import type { Note, NoteId, Tag, TagId } from './types'

export interface TagIndex {
  byId: Map<TagId, Tag>
  byName: Map<string, Tag>
  children: Map<TagId, Set<TagId>>
}

export function normalizeTagName(name: string): string {
  return name.replace(/^#/, '').trim().toLowerCase()
}

/** Edit distance with swaps of neighbouring letters counted as one edit (typos like "jpaan"). */
export function typoDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  return d[a.length][b.length]
}

/** Whether `typed`'s letters all appear in `name`, in order ("jpn" in "japan"). */
const inOrder = (typed: string, name: string) => {
  let i = 0
  for (const ch of name) if (ch === typed[i]) i++
  return i === typed.length
}

/**
 * How forgiving `#tag` is (Settings → Tag matching):
 *  - exact: only a tag with exactly that name.
 *  - standard: else names starting with it, else containing it, else a typo
 *    (two from 5 letters) or its letters in order when most of the name was typed.
 *  - loose: as standard, but letters in order count from 2 letters ("#jp" →
 *    #japan) however short, and up to three typos on longer names.
 */
export type TagMatch = 'exact' | 'standard' | 'loose'

const IN_ORDER = 10

/**
 * How well a typed tag name fits a tag: 0 exact, 1 the name starts with it, 2
 * contains it, 3 + typos for a close miss, IN_ORDER for its letters in order,
 * null for no match (see TagMatch).
 */
export function tagFit(typed: string, name: string, mode: TagMatch = 'standard'): number | null {
  if (!typed) return null
  if (name === typed) return 0
  if (mode === 'exact') return null
  if (name.startsWith(typed)) return 1
  if (name.includes(typed)) return 2
  const loose = mode === 'loose'
  if (typed.length < (loose ? 2 : 3)) return null
  const typos = typoDistance(typed, name)
  const allowed = typed.length >= 8 && loose ? 3 : typed.length >= 5 ? 2 : typed.length >= 3 ? 1 : 0
  if (typos <= allowed) return 3 + typos
  // Letters in order ("phtshp"); standard wants most of the name typed. All
  // such names fit equally (after any typo match), so #ps finds every p…s tag.
  if (inOrder(typed, name) && (loose || typed.length >= name.length / 2)) return IN_ORDER
  return null
}

/**
 * The tags `#typed` stands for: the tag with exactly that name, or else every
 * tag that fits best (all names starting with it, else all containing it,
 * else the closest misspellings). Empty if nothing is close.
 */
export function resolveTags(index: TagIndex, typed: string, mode: TagMatch = 'standard'): Tag[] {
  const name = normalizeTagName(typed)
  const exact = index.byName.get(name)
  if (exact) return [exact]
  let best = Infinity
  let found: Tag[] = []
  for (const tag of index.byId.values()) {
    const fit = tagFit(name, normalizeTagName(tag.name), mode)
    if (fit === null || fit > best) continue
    if (fit < best) [best, found] = [fit, []]
    found.push(tag)
  }
  return found.sort((a, b) => a.name.localeCompare(b.name))
}

/** Every `#word` in a query that isn't a tag's exact name, with the tags it was read as. */
export function looseTagMatches(query: string, index: TagIndex, mode: TagMatch = 'standard'): { typed: string; tags: Tag[] }[] {
  const out: { typed: string; tags: Tag[] }[] = []
  for (const m of query.matchAll(/(?:^|[\s(!-])#([^\s()"]+)/g)) {
    const typed = normalizeTagName(m[1])
    if (index.byName.has(typed) || out.some((x) => x.typed === typed)) continue
    out.push({ typed, tags: resolveTags(index, typed, mode) })
  }
  return out
}

export function buildTagIndex(tags: Iterable<Tag>): TagIndex {
  const byId = new Map<TagId, Tag>()
  const byName = new Map<string, Tag>()
  const children = new Map<TagId, Set<TagId>>()
  for (const t of tags) {
    byId.set(t.id, t)
    byName.set(normalizeTagName(t.name), t)
    children.set(t.id, new Set())
  }
  for (const t of byId.values()) {
    for (const p of t.parentIds) children.get(p)?.add(t.id)
  }
  return { byId, byName, children }
}

/** The tag plus every tag nested under it (cycle-safe). */
export function tagWithDescendants(index: TagIndex, id: TagId): Set<TagId> {
  const seen = new Set<TagId>()
  const stack = [id]
  while (stack.length) {
    const t = stack.pop()!
    if (seen.has(t)) continue
    seen.add(t)
    for (const c of index.children.get(t) ?? []) stack.push(c)
  }
  return seen
}

/** Tags with no parent: the top of the tag browser. */
export function rootTags(index: TagIndex): Tag[] {
  return [...index.byId.values()].filter((t) => t.parentIds.every((p) => !index.byId.has(p)))
}

/** The tag plus every tag it's nested under (cycle-safe). */
export function tagWithAncestors(index: TagIndex, id: TagId): Set<TagId> {
  const seen = new Set<TagId>()
  const stack = [id]
  while (stack.length) {
    const t = stack.pop()!
    if (seen.has(t)) continue
    seen.add(t)
    for (const p of index.byId.get(t)?.parentIds ?? []) if (index.byId.has(p)) stack.push(p)
  }
  return seen
}

export interface TagRow {
  tag: Tag
  depth: number
  /** Path of ids from the top, so a tag under two parents gets two distinct rows. */
  key: string
}

const byName = (a: Tag, b: Tag) => a.name.localeCompare(b.name)

/** The tag hierarchy flattened for display: each tag under each of its parents, A–Z. */
export function tagRows(index: TagIndex): TagRow[] {
  const rows: TagRow[] = []
  const walk = (tag: Tag, depth: number, path: TagId[]) => {
    const key = [...path, tag.id].join('/')
    rows.push({ tag, depth, key })
    const kids = [...(index.children.get(tag.id) ?? [])].map((id) => index.byId.get(id)!).sort(byName)
    for (const k of kids) if (!path.includes(k.id) && k.id !== tag.id) walk(k, depth + 1, [...path, tag.id])
  }
  for (const t of rootTags(index).sort(byName)) walk(t, 0, [])
  return rows
}

/** Rows whose tag name contains `text`, plus the rows above them so the nesting still reads. */
export function filterTagRows(rows: TagRow[], text: string): TagRow[] {
  const q = normalizeTagName(text)
  if (!q) return rows
  const hits = rows.filter((r) => r.tag.name.includes(q))
  return rows.filter((r) => hits.some((h) => h.key === r.key || h.key.startsWith(r.key + '/')))
}

export interface TagCount {
  /** Notes `#tag` matches: own or inherited, including tags nested under it. */
  all: number
  open: number
  /** Notes with the tag written on them directly. */
  own: number
}

export function tagCounts(index: TagIndex, notes: Iterable<Note>, effectiveTags: Map<NoteId, Set<TagId>>): Map<TagId, TagCount> {
  const counts = new Map<TagId, TagCount>([...index.byId.keys()].map((id) => [id, { all: 0, open: 0, own: 0 }]))
  for (const n of notes) {
    const hit = new Set<TagId>()
    for (const t of effectiveTags.get(n.id) ?? n.tags) for (const a of tagWithAncestors(index, t)) hit.add(a)
    for (const t of hit) {
      const c = counts.get(t)
      if (!c) continue
      c.all++
      if (n.status === 'open') c.open++
    }
    for (const t of new Set(n.tags)) {
      const c = counts.get(t)
      if (c) c.own++
    }
  }
  return counts
}

const RESERVED = new Set(['and', 'or', 'not'])

/** Why `name` can't be used for a tag (other than `selfId`), or null if it can. */
export function tagNameProblem(index: TagIndex, name: string, selfId?: TagId): string | null {
  const n = normalizeTagName(name)
  if (!n) return 'Name is empty'
  if (/[\s()"#&|]/.test(n) || /^[-!]/.test(n) || n.startsWith('is:')) return 'Use letters, digits, - or _ (no spaces)'
  if (RESERVED.has(n)) return `“${n}” is a query keyword`
  const other = index.byName.get(n)
  if (other && other.id !== selfId) return `#${n} already exists`
  return null
}

export function renameTag(tags: Tag[], id: TagId, name: string): Tag[] {
  return tags.map((t) => (t.id === id ? { ...t, name: normalizeTagName(name) } : t))
}

/** Nests `id` under `parentId` too. Null if that would put a tag inside itself. */
export function addTagParent(tags: Tag[], index: TagIndex, id: TagId, parentId: TagId): Tag[] | null {
  if (tagWithDescendants(index, id).has(parentId)) return null
  return tags.map((t) => (t.id === id && !t.parentIds.includes(parentId) ? { ...t, parentIds: [...t.parentIds, parentId] } : t))
}

export function removeTagParent(tags: Tag[], id: TagId, parentId: TagId): Tag[] {
  return tags.map((t) => (t.id === id ? { ...t, parentIds: t.parentIds.filter((p) => p !== parentId) } : t))
}

/**
 * Removes a tag: notes lose it, and tags nested under it move up to its parents
 * (so #skills > #art > #photoshop becomes #skills > #photoshop).
 */
export function deleteTag(tags: Tag[], notes: Iterable<Note>, id: TagId, now: number): { tags: Tag[]; notes: Note[] } {
  const gone = tags.find((t) => t.id === id)
  const lifted = gone?.parentIds ?? []
  const nextTags = tags
    .filter((t) => t.id !== id)
    .map((t) =>
      t.parentIds.includes(id) ? { ...t, parentIds: [...new Set([...t.parentIds.filter((p) => p !== id), ...lifted])] } : t,
    )
  const changed = [...notes].filter((n) => n.tags.includes(id)).map((n) => ({ ...n, tags: n.tags.filter((t) => t !== id), updatedAt: now }))
  return { tags: nextTags, notes: changed }
}
