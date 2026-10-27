import type { Graph } from '../graph'
import { availability } from '../status'
import { normalizeTagName, resolveTags, tagWithDescendants, type TagIndex, type TagMatch } from '../tags'
import type { Note, NoteId, TagId } from '../types'
import { parseQuery, type QueryNode } from './parse'

export interface QueryContext {
  graph: Graph
  tags: TagIndex
  effectiveTags: Map<NoteId, Set<TagId>>
  /** How forgiving `#tag` is (default standard). */
  tagMatch?: TagMatch
}

export type Matcher = (id: NoteId) => boolean

const tagNameOf = (ctx: QueryContext, t: TagId) => normalizeTagName(ctx.tags.byId.get(t)?.name ?? t)

/** What a bare word searches: title, todo, body, and the names of the note's effective tags. */
function searchableText(note: Note, ctx: QueryContext): string {
  const tags = [...(ctx.effectiveTags.get(note.id) ?? [])].map((t) => tagNameOf(ctx, t))
  return `${note.title}\n${note.todo}\n${note.body}\n${tags.join(' ')}`.toLowerCase()
}

export function compileQuery(query: string | QueryNode, ctx: QueryContext): Matcher {
  const ast = typeof query === 'string' ? parseQuery(query) : query
  // Text is lowercased once per compiled query, not per evaluation.
  const textCache = new Map<NoteId, string>()
  const textOf = (id: NoteId) => {
    let t = textCache.get(id)
    if (t === undefined) {
      t = searchableText(ctx.graph.notes.get(id)!, ctx)
      textCache.set(id, t)
    }
    return t
  }

  const compile = (node: QueryNode): Matcher => {
    switch (node.kind) {
      case 'all':
        return () => true
      case 'tag': {
        // Exact name, else the closest tags (#jpan finds #japan).
        const tags = resolveTags(ctx.tags, node.name, ctx.tagMatch)
        if (!tags.length) return () => false
        const accepted = new Set(tags.flatMap((t) => [...tagWithDescendants(ctx.tags, t.id)]))
        return (id) => {
          for (const t of ctx.effectiveTags.get(id) ?? []) if (accepted.has(t)) return true
          return false
        }
      }
      case 'text':
        return (id) => textOf(id).includes(node.value)
      case 'is':
        return compileIs(node.value, ctx)
      case 'not': {
        const child = compile(node.child)
        return (id) => !child(id)
      }
      case 'and': {
        const children = node.children.map(compile)
        return (id) => children.every((m) => m(id))
      }
      case 'or': {
        const children = node.children.map(compile)
        return (id) => children.some((m) => m(id))
      }
    }
  }

  return compile(ast)
}

function compileIs(value: string, ctx: QueryContext): Matcher {
  switch (value) {
    case 'done':
    case 'open':
    case 'blocked':
    case 'available':
      return (id) => {
        const a = availability(ctx.graph, id)
        return value === 'open' ? a !== 'done' : a === value
      }
    case 'exception':
      return (id) => ctx.graph.notes.get(id)!.completion === 'exception'
    default:
      return () => false
  }
}

export function filterNotes(query: string, ctx: QueryContext): NoteId[] {
  const match = compileQuery(query, ctx)
  return [...ctx.graph.notes.keys()].filter(match)
}

/**
 * Quick search for the command palette: query filtering plus a ranking that
 * puts title hits first. Example: "#tattoo save" finds "Save up $1,500".
 */
export function searchNotes(query: string, ctx: QueryContext): NoteId[] {
  const ast = parseQuery(query)
  const words = collectText(ast)
  const score = (id: NoteId) => {
    const note = ctx.graph.notes.get(id)!
    const title = note.title.toLowerCase()
    const ownTags = note.tags.map((t) => tagNameOf(ctx, t))
    let s = 0
    for (const w of words) {
      if (title.startsWith(w)) s += 3
      else if (title.includes(w)) s += 2
      // Notes carrying the tag themselves rank above ones that only inherit it.
      if (ownTags.some((t) => t.includes(w))) s += 1
    }
    return s
  }
  return filterNotes(query, ctx)
    .map((id) => ({ id, s: score(id) }))
    .sort((a, b) => b.s - a.s)
    .map((r) => r.id)
}

function collectText(node: QueryNode): string[] {
  switch (node.kind) {
    case 'text':
      return [node.value]
    case 'and':
    case 'or':
      return node.children.flatMap(collectText)
    default:
      return []
  }
}
