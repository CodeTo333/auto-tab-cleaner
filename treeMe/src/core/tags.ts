import type { Tag, TagId } from './types'

export interface TagIndex {
  byId: Map<TagId, Tag>
  byName: Map<string, Tag>
  children: Map<TagId, Set<TagId>>
}

export function normalizeTagName(name: string): string {
  return name.replace(/^#/, '').trim().toLowerCase()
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
