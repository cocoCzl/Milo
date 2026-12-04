import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConflictDiff } from './ConflictDiff'
import { changedRange } from './conflictDiffRange'
import { interfaceCopy } from './interfaceCopy'
const read = vi.hoisted(() => vi.fn())
const stopped = vi.hoisted(() => vi.fn(async () => undefined))
const watch = vi.hoisted(() =>
  vi
    .fn<(path: string, callback: () => void) => Promise<() => Promise<void>>>()
    .mockResolvedValue(stopped),
)
vi.mock('../file-system/nativeMarkdownFile', () => ({ readMarkdownFile: read }))
vi.mock('../file-system/nativeFileWatcher', () => ({ watchMarkdownFile: watch }))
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
  const refreshed = view.getByLabelText('Latest disk version')
  fireEvent(window, new Event('focus'))
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3))
  expect(view.getByRole('status')).toHaveTextContent('disk version changed')
  expect(view.getByLabelText('Latest disk version')).toBe(refreshed)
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

it('retains expanded DOM, scroll and focus on unchanged refresh, and displays both format states', async () => {
  const middle = Array.from({ length: 40 }, (_, i) => `common ${i}\n`).join('')
  read.mockResolvedValue({
    path: '/test.md',
    markdown: `disk\n${middle}end\n`,
    lineEnding: 'crlf',
    hasBom: true,
  })
  const capture = vi.fn(() => ({
    path: '/test.md',
    source: `local\n${middle}end\n`,
    title: 'test',
    revision: 2,
    lineEnding: 'lf' as const,
    hasBom: false,
  }))
  const view = render(<ConflictDiff active copy={interfaceCopy('en')} capture={capture} />)
  fireEvent.click(view.getByText('View differences'))
  await waitFor(() => expect(view.getAllByText(/Expand.*unchanged/)).toHaveLength(2))
  fireEvent.click(view.getAllByText(/Expand.*unchanged/)[0])
  const local = view.getByLabelText('Current editing snapshot')
  const disk = view.getByLabelText('Latest disk version')
  expect(local).toHaveTextContent('LF · BOM —')
  expect(disk).toHaveTextContent('CRLF · BOM ✓')
  const line = local.querySelectorAll('.conflict-diff__line')[20]
  const collapse = view.getAllByText('Collapse unchanged lines')[0]
  collapse.focus()
  const dialog = view.getByRole('dialog')
  dialog.scrollTop = 123
  fireEvent(window, new Event('focus'))
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  expect(local.querySelectorAll('.conflict-diff__line')[20]).toBe(line)
  expect(collapse).toHaveFocus()
  expect(dialog.scrollTop).toBe(123)
  expect(capture.mock.results[0].value.source).toBe(`local\n${middle}end\n`)
})

it('isolates late reads and cleans subscriptions and pending reads on close', async () => {
  const pending: ((value: unknown) => void)[] = []
  read.mockImplementation(() => new Promise((resolve) => pending.push(resolve)))
  const view = render(
    <ConflictDiff
      active
      copy={interfaceCopy('en')}
      capture={() => ({ path: '/test.md', source: 'local', title: 'test', revision: 0 })}
    />,
  )
  fireEvent.click(view.getByText('View differences'))
  await waitFor(() => expect(pending).toHaveLength(1))
  fireEvent.click(view.getByText('Refresh comparison'))
  await waitFor(() => expect(pending).toHaveLength(2))
  pending[1]({ path: '/test.md', markdown: 'newest', lineEnding: 'lf', hasBom: false })
  await waitFor(() =>
    expect(view.getByLabelText('Latest disk version')).toHaveTextContent('newest'),
  )
  pending[0]({ path: '/test.md', markdown: 'stale', lineEnding: 'lf', hasBom: false })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(view.getByLabelText('Latest disk version')).not.toHaveTextContent('stale')
  fireEvent.click(view.getByText('Refresh comparison'))
  await waitFor(() => expect(pending).toHaveLength(3))
  fireEvent.click(view.getByText('Cancel'))
  pending[2]({ path: '/test.md', markdown: 'closed', lineEnding: 'lf', hasBom: false })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(view.queryByRole('dialog')).toBeNull()
  expect(watch).toHaveBeenCalledWith('/test.md', expect.any(Function))
  expect(stopped).toHaveBeenCalledTimes(1)
})

it('refreshes on shared file events and cleans a watcher that becomes ready after close', async () => {
  let ready!: (stop: () => Promise<void>) => void
  watch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        ready = resolve
      }),
  )
  read.mockResolvedValue({ path: '/test.md', markdown: 'disk', lineEnding: 'lf', hasBom: false })
  const view = render(
    <ConflictDiff
      active
      copy={interfaceCopy('en')}
      capture={() => ({ path: '/test.md', source: 'local', title: 'test', revision: 0 })}
    />,
  )
  fireEvent.click(view.getByText('View differences'))
  await view.findByLabelText('Latest disk version')
  const event = watch.mock.calls[0][1]
  event()
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  fireEvent.click(view.getByText('Cancel'))
  ready(stopped)
  await waitFor(() => expect(stopped).toHaveBeenCalledTimes(1))
})

it('clearly labels the budget fallback and can expose its entire unchanged regions', async () => {
  const a = 'edge\n'.repeat(20) + 'a\n'.repeat(1200) + 'tail\n'.repeat(20)
  const b = 'edge\n'.repeat(20) + 'b\n'.repeat(1200) + 'tail\n'.repeat(20)
  read.mockResolvedValue({ path: '/test.md', markdown: b, lineEnding: 'lf', hasBom: false })
  const view = render(
    <ConflictDiff
      active
      copy={interfaceCopy('en')}
      capture={() => ({ path: '/test.md', source: a, title: 'test', revision: 0 })}
    />,
  )
  fireEvent.click(view.getByText('View differences'))
  await view.findByText(/Simplified comparison/)
  expect(view.getByLabelText('Current editing snapshot').querySelectorAll('mark')).toHaveLength(
    1200,
  )
  const left = view.getByLabelText('Current editing snapshot')
  while (left.querySelector('button[aria-expanded="false"]'))
    fireEvent.click(left.querySelector('button[aria-expanded="false"]')!)
  expect(
    view.getByLabelText('Current editing snapshot').querySelectorAll('.conflict-diff__line'),
  ).toHaveLength(1240)
})

it('reports format-only differences and read failures, and can recover manually', async () => {
  const file = { path: '/test.md', markdown: 'same\r\n', lineEnding: 'crlf', hasBom: true }
  read.mockResolvedValue(file)
  const view = render(
    <ConflictDiff
      active
      copy={interfaceCopy('en')}
      capture={() => ({
        path: '/test.md',
        source: 'same\n',
        title: 'test',
        revision: 0,
        lineEnding: 'lf',
        hasBom: false,
      })}
    />,
  )
  fireEvent.click(view.getByText('View differences'))
  await view.findByText('Text is identical; line endings or BOM differ.')
  read.mockRejectedValueOnce(new Error('Disk unavailable'))
  fireEvent.click(view.getByText('Refresh comparison'))
  await view.findByText('Error: Disk unavailable')
  expect(view.queryByLabelText('Latest disk version')).toBeNull()
  fireEvent.click(view.getByText('Refresh comparison'))
  await view.findByText('Text is identical; line endings or BOM differ.')
})
