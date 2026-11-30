import { expect, it } from 'vitest'
import { appendDirectoryChildren } from './mergeDirectoryPage'
import type { MarkdownTreeNode } from '../file-system/nativeMarkdownFile'

const file = (path: string): MarkdownTreeNode => ({
  path,
  name: path,
  isDirectory: false,
  children: [],
})
it('appends new paths in page order without replacing old entries or mutating either page', () => {
  const old = [file('/a'), file('/b')]
  const incoming = [file('/b'), file('/d'), file('/c')]
  const result = appendDirectoryChildren(old, incoming)
  expect(result).toEqual([old[0], old[1], incoming[1], incoming[2]])
  expect(result[1]).toBe(old[1])
  expect(old).toHaveLength(2)
  expect(incoming).toHaveLength(3)
})
it('preserves existing duplicates and duplicates within a new page under the original exact-path rule', () => {
  const old = [file('/a'), file('/a')]
  const incoming = [file('/a'), file('/b'), file('/b'), file('/A')]
  expect(appendDirectoryChildren(old, incoming)).toEqual([
    ...old,
    incoming[1],
    incoming[2],
    incoming[3],
  ])
  expect(appendDirectoryChildren([], incoming)).toEqual(incoming)
})
it('does not retain a path index across refreshed listings', () => {
  const a = file('/a'),
    b = file('/b')
  expect(appendDirectoryChildren([a], [a, b])).toEqual([a, b])
  expect(appendDirectoryChildren([b], [a])).toEqual([b, a])
})
