import { expect, it, vi } from 'vitest'
import { DirectoryRows, type ListingRows } from './directoryRows'
import type { MarkdownTreeNode } from '../file-system/nativeMarkdownFile'

const file = (path: string): MarkdownTreeNode => ({
  path,
  name: path,
  isDirectory: false,
  children: [],
})
const listing = (path: string, children: MarkdownTreeNode[]): ListingRows => ({
  page: { ...file(path), isDirectory: true, children },
  loading: false,
  error: null,
  more: vi.fn(),
  retry: vi.fn(),
})
it('preserves order, object identity and duplicate occurrences without changing directory data', () => {
  const model = new DirectoryRows('/root'),
    a = file('/root/a.md'),
    b = file('/root/b.md')
  model.listing('/root', listing('/root', [a, b, a]))
  const rows = model.getSnapshot()
  expect(rows.map((row) => row.kind === 'entry' && row.node)).toEqual([a, b, a])
  expect(rows[0].kind === 'entry' && rows[0].node).toBe(a)
  expect(new Set(rows.map((row) => row.key)).size).toBe(3)
  expect(model.getSnapshot()).toBe(rows)
})
it('keeps replacements when an older publisher cleans up and removes all unmounted controller records', async () => {
  const model = new DirectoryRows('/root'),
    callback = vi.fn(),
    unsubscribe = model.subscribe(callback)
  const cleanOld = model.listing('/root', listing('/root', [file('/root/old.md')]))
  const cleanNew = model.listing('/root', listing('/root', [file('/root/new.md')]))
  cleanOld()
  expect(model.getSnapshot()).toHaveLength(1)
  const row = model.getSnapshot()[0]
  expect(row.kind === 'entry' && row.node.path).toBe('/root/new.md')
  await Promise.resolve()
  expect(callback).toHaveBeenCalledOnce()
  cleanNew()
  expect(model.getSnapshot()).toEqual([])
  unsubscribe()
  await Promise.resolve()
  expect(callback).toHaveBeenCalledOnce()
})
