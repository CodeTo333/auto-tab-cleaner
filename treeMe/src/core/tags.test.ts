import { describe, expect, it } from 'vitest'
import { seedNotes, seedTags } from '../data/seed'
import {
  addTagParent,
  buildGraph,
  buildTagIndex,
  computeEffectiveTags,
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
