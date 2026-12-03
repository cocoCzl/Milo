import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConflictDiff } from './ConflictDiff'
import { changedRange } from './conflictDiffRange'
import { interfaceCopy } from './interfaceCopy'
const read = vi.hoisted(() => vi.fn())
vi.mock('../file-system/nativeMarkdownFile', () => ({ readMarkdownFile: read }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it('shows local and disk snapshots read-only, refreshes changed disk and restores trigger focus', async () => {
  let disk = 'disk before\n'
  read.mockImplementation(async () => ({
    path: '/test.md',
    markdown: disk,
    lineEnding: 'lf',
    hasBom: false,
  }))
  const capture = vi.fn(() => ({
    path: '/test.md',
    source: 'local unsaved\n',
    title: 'test',
    revision: 2,
  }))
  const view = render(<ConflictDiff active copy={interfaceCopy('en')} capture={capture} />)
  const trigger = view.getByRole('button', { name: 'View differences' })
  fireEvent.click(trigger)
  await waitFor(() =>
    expect(view.getByLabelText('Latest disk version')).toHaveTextContent('disk before'),
  )
  expect(view.getByLabelText('Current editing snapshot')).toHaveTextContent('local unsaved')
  disk = 'disk after\n'
  fireEvent.click(view.getByRole('button', { name: 'Refresh comparison' }))
  await waitFor(() => expect(view.getByRole('status')).toHaveTextContent('disk version changed'))
  expect(view.getByLabelText('Latest disk version')).toHaveTextContent('disk after')
  fireEvent.click(view.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(trigger).toHaveFocus())
})
it('highlights a bounded changed range while retaining every byte and line break', () => {
  for (const [a, b] of [
    ['same\n', 'same\n'],
    ['head\na\nend\n', 'head\nb\nend\n'],
    ['', 'a'],
    ['a\r\n', 'a\n'],
  ]) {
    const range = changedRange(a, b)
    expect(range.left.join('')).toBe(a)
    expect(range.right.join('')).toBe(b)
  }
})
