import { describe, expect, it } from 'vitest'
import { seedNotes, seedTags } from '../data/seed'
import {
  addTagParent,
  buildGraph,
  buildTagIndex,
  compileQuery,
  computeEffectiveTags,
  looseTagMatches,
  resolveTags,
  tagSuggestions,
  deleteTag,
  filterTagRows,
  listMove,
  renameTag,
  tagCounts,
  tagNameProblem,
  tagRows,
} from './index'

const index = buildTagIndex(seedTags)

describe('tag browser', () => {
  it('rows nest children under parents, A–Z', () => {
    const rows = tagRows(index)
    const skills = rows.findIndex((r) => r.tag.id === 'skills')
    const ps = rows.find((r) => r.tag.id === 'photoshop')!
    expect(ps.depth).toBe(1)
    expect(ps.key).toBe('skills/photoshop')
    expect(rows.indexOf(ps)).toBeGreaterThan(skills)
    const top = rows.filter((r) => r.depth === 0).map((r) => r.tag.name)
    expect(top).toEqual([...top].sort())
  })

  it('counts include inherited tags and nested tags', () => {
    const graph = buildGraph(seedNotes)
    const counts = tagCounts(index, seedNotes, computeEffectiveTags(graph))
    const own = seedNotes.filter((n) => n.tags.includes('photoshop')).length
    expect(counts.get('photoshop')!.own).toBe(own)
    // Subtasks inherit #photoshop, so more notes match than carry it.
    expect(counts.get('photoshop')!.all).toBeGreaterThan(own)
    // #skills matches everything under #photoshop and #cooking.
    expect(counts.get('skills')!.all).toBeGreaterThanOrEqual(counts.get('photoshop')!.all + 1)
  })

  it('filter keeps matches and the rows above them', () => {
    const rows = filterTagRows(tagRows(index), 'photo')
    expect(rows.map((r) => r.key)).toEqual(['skills', 'skills/photoshop'])
    expect(filterTagRows(tagRows(index), '')).toHaveLength(tagRows(index).length)
  })

  it('validates names', () => {
    expect(tagNameProblem(index, 'photoshop')).toMatch(/exists/)
    expect(tagNameProblem(index, 'photoshop', 'photoshop')).toBeNull()
    expect(tagNameProblem(index, 'two words')).toMatch(/spaces/)
    expect(tagNameProblem(index, 'or')).toMatch(/keyword/)
    expect(tagNameProblem(index, '#Fresh-Tag')).toBeNull()
  })

  it('rename keeps the id; nesting refuses loops', () => {
    const renamed = renameTag(seedTags, 'photoshop', 'PS')
    expect(renamed.find((t) => t.id === 'photoshop')!.name).toBe('ps')
    expect(addTagParent(seedTags, index, 'skills', 'photoshop')).toBeNull()
    expect(addTagParent(seedTags, index, 'skills', 'skills')).toBeNull()
    const nested = addTagParent(seedTags, index, 'dogs', 'animals')!
    expect(nested.find((t) => t.id === 'dogs')!.parentIds).toContain('animals')
  })

  it('delete strips the tag from notes and lifts its children', () => {
    const { tags, notes } = deleteTag(seedTags, seedNotes, 'skills', 1)
    expect(tags.some((t) => t.id === 'skills')).toBe(false)
    expect(tags.find((t) => t.id === 'photoshop')!.parentIds).not.toContain('skills')
    expect(notes.every((n) => !n.tags.includes('skills'))).toBe(true)
  })
})

describe('listMove', () => {
  const items = ['a', 'b', 'c', 'd']
  it('moves, clamps and jumps', () => {
    expect(listMove(items, null, 'down')).toBe('a')
    expect(listMove(items, 'a', 'down', 2)).toBe('c')
    expect(listMove(items, 'd', 'down')).toBe('d')
    expect(listMove(items, 'c', 'first')).toBe('a')
    expect(listMove(items, 'a', 'last')).toBe('d')
    expect(listMove(items, 'a', 'last', 2)).toBe('b')
    expect(listMove(items, 'b', 'left')).toBe('b')
  })
})

describe('fuzzy #tags', () => {
  const names = (typed: string) => resolveTags(index, typed).map((t) => t.name)
  it('an exact name wins over longer names it starts', () => {
    expect(names('dogs')).toEqual(['dogs'])
    expect(names('#Japan')).toEqual(['japan'])
  })
  it('else every tag starting with it, else containing it', () => {
    expect(names('ja')).toEqual(['japan'])
    expect(names('s')).toEqual(['school', 'skills'])
    expect(names('shop')).toEqual(['photoshop'])
  })
  it('else close misspellings and letters in order', () => {
    expect(names('jpan')).toEqual(['japan'])
    expect(names('jaapn')).toEqual(['japan'])
    expect(names('photshop')).toEqual(['photoshop'])
    expect(names('phtshp')).toEqual(['photoshop'])
    expect(names('dgo')).toEqual([]) // two edits on a 3-letter word is too far
    expect(names('zzzz')).toEqual([])
    expect(names('xy')).toEqual([])
  })
  it('the filter uses it: #jpan shows the Japan tree, and the box says how it was read', () => {
    const graph = buildGraph(seedNotes)
    const ctx = { graph, tags: index, effectiveTags: computeEffectiveTags(graph) }
    const hits = (q: string) => seedNotes.filter((n) => compileQuery(q, ctx)(n.id)).map((n) => n.id)
    expect(hits('#jpan')).toEqual(hits('#japan'))
    expect(hits('#jpan')).toContain('jp-move')
    // Exact names still mean exactly that tag.
    expect(new Set(hits('#dogs && not #animals'))).toEqual(new Set(['dog-adopt', 'dog-find', 'dog-pick-breed', 'dog-breeds']))
    expect(looseTagMatches('#jpan or #dogs -#zzzz', index).map((m) => [m.typed, m.tags.map((t) => t.name)])).toEqual([
      ['jpan', ['japan']],
      ['zzzz', []],
    ])
  })
  it('autocomplete offers misspelled matches too', () => {
    expect(tagSuggestions('#jpan', 5, index)!.items.map((i) => i.tag.name)).toEqual(['japan'])
    expect(tagSuggestions('#pho', 4, index)!.items[0].tag.name).toBe('photoshop')
  })
})

describe('tag matching modes', () => {
  const names = (typed: string, mode: 'exact' | 'standard' | 'loose') => resolveTags(index, typed, mode).map((t) => t.name)
  it('exact only takes exact names', () => {
    expect(names('japan', 'exact')).toEqual(['japan'])
    expect(names('ja', 'exact')).toEqual([])
    expect(names('jpan', 'exact')).toEqual([])
  })
  it('loose takes 2 letters in order, which standard does not', () => {
    expect(names('jp', 'standard')).toEqual([])
    expect(names('jp', 'loose')).toEqual(['japan'])
    expect(names('ps', 'loose')).toEqual(['photoshop', 'projects'])
    expect(names('phsp', 'standard')).toEqual([])
    expect(names('phsp', 'loose')).toEqual(['photoshop'])
  })
  it('every mode still prefers exact, then prefix', () => {
    for (const mode of ['standard', 'loose'] as const) {
      expect(names('dogs', mode)).toEqual(['dogs'])
      expect(names('ja', mode)).toEqual(['japan'])
    }
  })
  it('the query follows the mode', () => {
    const graph = buildGraph(seedNotes)
    const base = { graph, tags: index, effectiveTags: computeEffectiveTags(graph) }
    const count = (q: string, tagMatch: 'exact' | 'standard' | 'loose') => seedNotes.filter((n) => compileQuery(q, { ...base, tagMatch })(n.id)).length
    expect(count('#jp', 'standard')).toBe(0)
    expect(count('#jp', 'loose')).toBe(count('#japan', 'exact'))
    expect(count('#jpan', 'exact')).toBe(0)
  })
  it('autocomplete in exact mode still completes prefixes', () => {
    expect(tagSuggestions('#ja', 3, index, 'exact')!.items.map((i) => i.tag.name)).toEqual(['japan'])
    expect(tagSuggestions('#jp', 3, index, 'loose')!.items.map((i) => i.tag.name)).toEqual(['japan'])
  })
})
