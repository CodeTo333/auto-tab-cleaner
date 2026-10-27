import { describe, expect, it } from 'vitest'
import { buildLinkIndex, createNote, nearestThatWay, openWikiLink, renamedLinks, retargetLinks, wikiLinks, type Note } from './index'

let t = 0
const note = (id: string, title: string, body = '', todo = ''): Note => ({ ...createNote({ title, body, todo }, ++t), id })

describe('wikilinks', () => {
  it('finds [[Title]] and [[Title|shown]]', () => {
    expect(wikiLinks('see [[Learn kanji]] and [[ Tutor | my tutor ]], not [[]] or [a]')).toEqual([
      { target: 'Learn kanji', alias: undefined, from: 4, to: 19 },
      { target: 'Tutor', alias: 'my tutor', from: 24, to: 46 },
    ])
  })

  it('indexes links both ways, ignoring case and repeats; unknown titles are missing', () => {
    const notes = [
      note('a', 'Learn kanji'),
      note('b', 'Tutor', 'after [[learn KANJI]] and [[Learn kanji]] and [[Nope]]'),
      note('c', 'Plan', '', '- [ ] [[Tutor]] then [[Learn kanji]]'),
      note('d', 'Self', '[[Self]]'),
    ]
    const ix = buildLinkIndex(notes)
    expect(ix.out.get('b')).toEqual(['a'])
    expect(ix.out.get('c')).toEqual(['b', 'a'])
    expect(ix.back.get('a')).toEqual(['b', 'c'])
    expect(ix.missing.get('b')).toEqual(['Nope'])
    expect(ix.out.get('d')).toBeUndefined()
  })

  it('a repeated title means the oldest note', () => {
    const ix = buildLinkIndex([note('new', 'Same'), note('x', 'X', '[[same]]')].map((n, i) => ({ ...n, createdAt: 10 - i })))
    expect(ix.out.get('x')).toEqual(['new'])
  })

  it('renaming rewrites the links that pointed at the old title, keeping shown text', () => {
    expect(retargetLinks('[[old]] [[Old|o]] [[other]]', 'Old', 'New')).toBe('[[New]] [[New|o]] [[other]]')
    const notes = [note('a', 'New name'), note('b', 'B', 'see [[old name]]', '[[Old name|it]]'), note('c', 'C', 'nothing')]
    expect(renamedLinks(notes, 'a', 'Old name')).toEqual([{ id: 'b', patch: { title: 'B', body: 'see [[New name]]', todo: '[[New name|it]]' } }])
  })

  it('rename leaves links alone when the old title still belongs to a note, or the new one is empty or taken', () => {
    const b = note('b', 'B', '[[Old]]')
    expect(renamedLinks([note('a', 'New'), note('o', 'Old'), b], 'a', 'Old')).toEqual([])
    expect(renamedLinks([note('a', ' '), b], 'a', 'Old')).toEqual([])
    expect(renamedLinks([note('a', 'Taken'), note('t', 'Taken'), b], 'a', 'Old')).toEqual([])
    expect(renamedLinks([note('a', 'old'), b], 'a', 'Old')).toEqual([])
  })

  it('spots an unfinished [[ before the caret', () => {
    expect(openWikiLink('go to [[Lea')).toEqual({ typed: 'Lea', from: 8 })
    expect(openWikiLink('go to [[')).toEqual({ typed: '', from: 8 })
    expect(openWikiLink('[[done]] x')).toBeNull()
  })
})

describe('graph navigation', () => {
  const pts = new Map([
    ['a', { x: 0, y: 0 }],
    ['right', { x: 50, y: 10 }],
    ['far-right', { x: 200, y: 0 }],
    ['below', { x: 5, y: 40 }],
    ['steep', { x: 30, y: -100 }],
  ])
  it('h/j/k/l go to the nearest dot that way, preferring ones near straight', () => {
    expect(nearestThatWay(pts, 'a', 'right')).toBe('right')
    expect(nearestThatWay(pts, 'a', 'down')).toBe('below')
    expect(nearestThatWay(pts, 'a', 'up')).toBe('steep')
    expect(nearestThatWay(pts, 'a', 'left')).toBeNull()
    expect(nearestThatWay(pts, 'below', 'right')).toBe('right')
  })
})
