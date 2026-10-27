import { normalizeTagName, tagFit, type TagIndex, type TagMatch } from './tags'
import type { Tag } from './types'

export interface TagSuggestion {
  tag: Tag
  /** Hierarchy path for display, e.g. "skills › photoshop". */
  path: string
}

export interface TagSuggestions {
  /** Span of the `#partial` under the caret, including the `#`. */
  range: [number, number]
  partial: string
  items: TagSuggestion[]
}

const BOUNDARY = /[\s()"]/

/**
 * Tag completions for the `#word` under the caret, or null if the caret isn't
 * in one. Prefix matches come first, then substring matches, then close
 * misspellings (closest first; how close depends on `mode`).
 */
export function tagSuggestions(input: string, caret: number, index: TagIndex, mode: TagMatch = 'standard'): TagSuggestions | null {
  let start = caret
  while (start > 0 && !BOUNDARY.test(input[start - 1])) start--
  let end = caret
  while (end < input.length && !BOUNDARY.test(input[end])) end++

  const hash = input.indexOf('#', start)
  // Allow a leading negation: -#tag, !#tag.
  if (hash === -1 || hash >= caret || !/^[-!]*$/.test(input.slice(start, hash))) return null

  const partial = normalizeTagName(input.slice(hash + 1, caret))
  const fits: { item: TagSuggestion; fit: number }[] = []
  for (const tag of index.byId.values()) {
    const name = normalizeTagName(tag.name)
    // An empty partial (just "#") offers every tag; an exact name sorts with the other prefix matches.
    // Completing still offers names starting with / containing what's typed in exact mode.
    const fit = partial ? (mode === 'exact' ? (name.startsWith(partial) ? 1 : name.includes(partial) ? 2 : null) : tagFit(partial, name, mode)) : 1
    if (fit !== null) fits.push({ item: { tag, path: tagPath(index, tag) }, fit: Math.max(fit, 1) })
  }
  fits.sort((a, b) => a.fit - b.fit || a.item.tag.name.localeCompare(b.item.tag.name))
  return { range: [hash, end], partial, items: fits.map((f) => f.item) }
}

/** Replaces the suggestion range with `#name ` and returns the new value and caret. */
export function applyTagSuggestion(input: string, range: [number, number], tag: Tag): { value: string; caret: number } {
  const insert = `#${tag.name}`
  const after = input.slice(range[1])
  const spacer = after.startsWith(' ') ? '' : ' '
  const value = input.slice(0, range[0]) + insert + spacer + after
  return { value, caret: range[0] + insert.length + 1 }
}

/** First-parent chain, root first. */
export function tagPath(index: TagIndex, tag: Tag): string {
  const names = [tag.name]
  const seen = new Set([tag.id])
  let cur = tag
  for (;;) {
    const parent = cur.parentIds.map((p) => index.byId.get(p)).find((p) => p && !seen.has(p.id))
    if (!parent) break
    names.unshift(parent.name)
    seen.add(parent.id)
    cur = parent
  }
  return names.join(' › ')
}
