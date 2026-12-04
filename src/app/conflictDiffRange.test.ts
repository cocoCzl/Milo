import { expect, it } from 'vitest'
import { diffLines } from './conflictDiffRange'

it.each([
  ['', ''],
  ['', 'new\n'],
  ['old\n', ''],
  ['a', 'a\n'],
  ['same\nx\nsame\nx\n', 'same\nx\nx\nsame\n'],
  ['a\r\nb\r\n', 'a\nb\n'],
])('retains all bytes and line boundaries: %j / %j', (a, b) => {
  const diff = diffLines(a, b)
  expect(diff.left.join('')).toBe(a)
  expect(diff.right.join('')).toBe(b)
  expect(diff.parts.map((p) => diff.left.slice(p.leftFrom, p.leftTo).join('')).join('')).toBe(a)
  expect(diff.parts.map((p) => diff.right.slice(p.rightFrom, p.rightTo).join('')).join('')).toBe(b)
  for (const p of diff.parts.filter((p) => !p.changed))
    expect(diff.left.slice(p.leftFrom, p.leftTo)).toEqual(diff.right.slice(p.rightFrom, p.rightTo))
  expect(diff.parts.some((p) => p.changed)).toBe(a !== b)
})

it('separates distant modifications, insertions and deletions without highlighting common lines', () => {
  const middle = Array.from({ length: 100 }, (_, i) => `unchanged ${i}\n`).join('')
  const diff = diffLines(`old\n${middle}delete\nend\n`, `new\n${middle}end\ninsert\n`)
  const changes = diff.parts.filter((p) => p.changed)
  expect(changes).toHaveLength(3)
  expect(changes.map((p) => diff.left.slice(p.leftFrom, p.leftTo).join(''))).toEqual([
    'old\n',
    'delete\n',
    '',
  ])
  expect(changes.map((p) => diff.right.slice(p.rightFrom, p.rightTo).join(''))).toEqual([
    'new\n',
    '',
    'insert\n',
  ])
  expect(diff.simplified).toBe(false)
})

it('falls back to a single bounded range above the cell budget, retaining the full document', () => {
  const a = 'head\n' + Array.from({ length: 1200 }, (_, i) => `a${i}\n`).join('') + 'tail\n'
  const b = a.replace(/a/g, 'b')
  const diff = diffLines(a, b)
  expect(diff.simplified).toBe(true)
  expect(diff.parts.filter((p) => p.changed)).toHaveLength(1)
  expect(diff.left.join('')).toBe(a)
  expect(diff.right.join('')).toBe(b)
  expect(diffLines('a\nb\nc\n', 'x\nb\ny\n', 4).simplified).toBe(true)
  expect(diffLines('', b, 1).simplified).toBe(false)
})

it('keeps repeated-line alignments deterministic across many small input combinations', () => {
  const samples = ['', 'a', 'b\n', 'a\na\n', 'a\nb\na', 'b\na\nb\n']
  for (const a of samples)
    for (const b of samples) {
      const diff = diffLines(a, b)
      const ai: number[] = [],
        bi: number[] = []
      for (const p of diff.parts) {
        for (let i = p.leftFrom; i < p.leftTo; i++) ai.push(i)
        for (let i = p.rightFrom; i < p.rightTo; i++) bi.push(i)
        if (!p.changed)
          expect(diff.left.slice(p.leftFrom, p.leftTo)).toEqual(
            diff.right.slice(p.rightFrom, p.rightTo),
          )
      }
      expect(ai).toEqual(diff.left.map((_, i) => i))
      expect(bi).toEqual(diff.right.map((_, i) => i))
    }
})
