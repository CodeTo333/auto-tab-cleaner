import type { Note, NoteId } from './types'

/** `[[Title]]` or `[[Title|shown text]]`. No brackets or line breaks inside. */
export const WIKILINK = /\[\[([^[\]|\n]+?)(?:\|([^[\]\n]+?))?\]\]/g

export interface WikiLink {
  target: string
  alias?: string
  from: number
  to: number
}

export function wikiLinks(text: string): WikiLink[] {
  return [...text.matchAll(WIKILINK)].map((m) => ({
    target: m[1].trim(),
    alias: m[2]?.trim() || undefined,
    from: m.index!,
    to: m.index! + m[0].length,
  }))
}

/** Titles match ignoring case and surrounding / repeated spaces. */
export const titleKey = (title: string) => title.trim().replace(/\s+/g, ' ').toLowerCase()

export interface LinkIndex {
  /** Title key → note (the oldest one when titles repeat). */
  byTitle: Map<string, NoteId>
  /** Notes each note links to, in order of first mention. */
  out: Map<NoteId, NoteId[]>
  /** Notes linking to each note. */
  back: Map<NoteId, NoteId[]>
  /** Link targets with no note of that title, per note. */
  missing: Map<NoteId, string[]>
}

const linkText = (n: Note) => `${n.title}\n${n.todo}\n${n.body}`

export function buildLinkIndex(notes: Iterable<Note>): LinkIndex {
  const all = [...notes].sort((a, b) => a.createdAt - b.createdAt)
  const byTitle = new Map<string, NoteId>()
  for (const n of all) {
    const key = titleKey(n.title)
    if (key && !byTitle.has(key)) byTitle.set(key, n.id)
  }
  const out = new Map<NoteId, NoteId[]>()
  const back = new Map<NoteId, NoteId[]>()
  const missing = new Map<NoteId, string[]>()
  for (const n of all) {
    for (const { target } of wikiLinks(linkText(n))) {
      const to = byTitle.get(titleKey(target))
      if (!to) {
        const list = missing.get(n.id) ?? []
        if (!list.some((t) => titleKey(t) === titleKey(target))) missing.set(n.id, [...list, target])
        continue
      }
      if (to === n.id || out.get(n.id)?.includes(to)) continue
      out.set(n.id, [...(out.get(n.id) ?? []), to])
      back.set(to, [...(back.get(to) ?? []), n.id])
    }
  }
  return { byTitle, out, back, missing }
}

/** The note a link points at, if any. */
export const resolveLink = (index: LinkIndex, target: string): NoteId | undefined => index.byTitle.get(titleKey(target))

/** `text` with links to `from` pointing at `to` instead; the shown text of `[[x|shown]]` is kept. */
export function retargetLinks(text: string, from: string, to: string): string {
  const key = titleKey(from)
  return text.replace(WIKILINK, (all, target: string, alias?: string) =>
    titleKey(target) === key ? `[[${to}${alias ? `|${alias}` : ''}]]` : all,
  )
}

/**
 * After a note was renamed from `oldTitle`, the notes whose links to it need
 * rewriting, rewritten (fields only; the caller stamps them). Nothing changes
 * when another note still has the old title (the links now mean that one),
 * when the new title is empty or taken, or when the title didn't really change.
 */
export function renamedLinks(notes: Iterable<Note>, id: NoteId, oldTitle: string): { id: NoteId; patch: Pick<Note, 'title' | 'todo' | 'body'> }[] {
  const all = [...notes]
  const self = all.find((n) => n.id === id)
  const newTitle = self?.title.trim() ?? ''
  if (!self || !newTitle || !titleKey(oldTitle) || titleKey(oldTitle) === titleKey(newTitle)) return []
  const others = all.filter((n) => n.id !== id)
  if (others.some((n) => titleKey(n.title) === titleKey(oldTitle) || titleKey(n.title) === titleKey(newTitle))) return []
  return all.flatMap((n) => {
    const patch = {
      title: retargetLinks(n.title, oldTitle, newTitle),
      todo: retargetLinks(n.todo, oldTitle, newTitle),
      body: retargetLinks(n.body, oldTitle, newTitle),
    }
    return patch.title === n.title && patch.todo === n.todo && patch.body === n.body ? [] : [{ id: n.id, patch }]
  })
}

/** If the text before the caret is an unfinished `[[…`, what was typed after `[[` and where it starts. */
export function openWikiLink(before: string): { typed: string; from: number } | null {
  const m = /\[\[([^[\]|\n]*)$/.exec(before)
  return m ? { typed: m[1], from: m.index + 2 } : null
}
