import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DirectoryRows, type ListingRows } from './directoryRows'
import { WindowedDirectoryTree } from './WindowedDirectoryTree'
import { interfaceCopy } from '../app/interfaceCopy'
import type { MarkdownTreeNode } from '../file-system/nativeMarkdownFile'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const file = (path: string): MarkdownTreeNode => ({
  path,
  name: path.split('/').at(-1)!,
  isDirectory: false,
  children: [],
})
const folder = (path: string, children: MarkdownTreeNode[] = []): MarkdownTreeNode => ({
  ...file(path),
  isDirectory: true,
  children,
})
function setup(model: DirectoryRows) {
  const scroller = document.body.appendChild(document.createElement('div'))
  scroller.className = 'file-sidebar__body'
  Object.defineProperty(scroller, 'clientHeight', { value: 120 })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(
      0,
      this === scroller ? 0 : (Number.parseFloat(this.style.top) || 0) - scroller.scrollTop,
      224,
      this === scroller ? 120 : 33,
    )
  })
  const open = vi.fn()
  return {
    scroller,
    open,
    ...render(
      <WindowedDirectoryTree
        model={model}
        activeFile="/root/sub/a.md"
        onOpenFile={open}
        copy={interfaceCopy('en').sidebar}
        initialScrollTop={0}
      />,
      { container: scroller },
    ),
  }
}
it('proves the minimum mixed scene: expanded child, continuation failure/retry and persistent controller data', async () => {
  const model = new DirectoryRows('/root')
  const sub = folder('/root/sub')
  const root: ListingRows = {
    page: folder('/root', [sub, file('/root/end.md')]),
    loading: false,
    error: null,
    more: vi.fn(),
    retry: vi.fn(),
  }
  const child: ListingRows = {
    page: { ...folder(sub.path, [file('/root/sub/a.md')]), nextOffset: 200 },
    loading: false,
    error: null,
    more: () => {
      model.listing(sub.path, { ...child, error: 'Temporary permission failure' })
    },
    retry: () => {
      model.listing(sub.path, {
        ...child,
        page: folder(sub.path, [file('/root/sub/a.md'), file('/root/sub/b.md')]),
      })
    },
  }
  model.listing('/root', root)
  model.listing(sub.path, child)
  model.branch(sub.path, { expanded: true, expand: vi.fn(), refresh: vi.fn() })
  const view = setup(model)
  expect(view.getByRole('button', { name: 'sub' })).toHaveAttribute('aria-expanded', 'true')
  expect(view.getByRole('button', { name: 'a.md' })).toHaveAttribute('aria-current', 'page')
  expect(view.getByRole('treeitem', { name: 'a.md' })).toHaveAttribute('aria-level', '2')
  expect(view.getByRole('treeitem', { name: 'Load more…' })).toHaveAttribute('aria-level', '2')
  expect(view.getByRole('treeitem', { name: 'Load more…' })).toHaveAttribute('aria-posinset', '2')
  expect(view.getByRole('treeitem', { name: 'a.md' })).toHaveAttribute('aria-setsize', '2')
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: 'Load more…' }))
  })
  expect(view.getByRole('alert')).toHaveTextContent('Temporary permission failure')
  expect(view.getByRole('alert').parentElement!.style.height).toBe('')
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: 'Retry' }))
  })
  expect(view.getByRole('button', { name: 'b.md' })).toBeInTheDocument()
  expect(view.queryByRole('alert')).not.toBeInTheDocument()
  expect(
    model
      .getSnapshot()
      .filter((row) => row.kind === 'entry')
      .map((row) => row.node.path),
  ).toEqual(['/root/sub', '/root/sub/a.md', '/root/sub/b.md', '/root/end.md'])
})
it('navigates the complete sequence with position metadata and releases a pinned row on Tab departure', () => {
  const model = new DirectoryRows('/root')
  model.listing('/root', {
    page: folder(
      '/root',
      Array.from({ length: 10000 }, (_, i) => file(`/root/${i}.md`)),
    ),
    loading: false,
    error: null,
    more: vi.fn(),
    retry: vi.fn(),
  })
  const view = setup(model)
  act(() => view.getByRole('button', { name: '0.md' }).focus())
  fireEvent.keyDown(document.activeElement!, { key: 'End' })
  const last = view.getByRole('button', { name: '9999.md' })
  expect(last).toHaveFocus()
  expect(last.closest('[role="treeitem"]')).toHaveAttribute('aria-posinset', '10000')
  expect(last.closest('[role="treeitem"]')).toHaveAttribute('aria-setsize', '10000')
  fireEvent.keyDown(last, { key: 'ArrowUp' })
  expect(view.getByRole('button', { name: '9998.md' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'Home' })
  expect(view.getByRole('button', { name: '0.md' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'PageDown' })
  expect(view.getByRole('button', { name: '3.md' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'PageUp' })
  expect(view.getByRole('button', { name: '0.md' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown', isComposing: true })
  expect(view.getByRole('button', { name: '0.md' })).toHaveFocus()
  fireEvent.click(document.activeElement!)
  expect(view.open).toHaveBeenCalledWith('/root/0.md')
  act(() => {
    view.scroller.scrollTop = 9000 * 33
    fireEvent.scroll(view.scroller)
  })
  const outside = document.body.appendChild(document.createElement('button'))
  act(() => outside.focus())
  expect(outside).toHaveFocus()
  expect(view.queryByRole('button', { name: '0.md' })).not.toBeInTheDocument()
  outside.remove()
})
it('anchors the same visible file through expansion, append, collapse and insertion above it', async () => {
  const model = new DirectoryRows('/root'),
    sub = folder('/root/sub')
  const listing = {
    page: folder('/root', [sub, ...Array.from({ length: 200 }, (_, i) => file(`/root/${i}.md`))]),
    loading: false,
    error: null,
    more: vi.fn(),
    retry: vi.fn(),
  }
  const branch = { expanded: false, expand: vi.fn(), refresh: vi.fn() }
  model.listing('/root', listing)
  model.branch(sub.path, branch)
  model.listing(sub.path, {
    ...listing,
    page: folder(
      sub.path,
      Array.from({ length: 40 }, (_, i) => file(`${sub.path}/${i}.md`)),
    ),
  })
  const view = setup(model)
  act(() => {
    view.scroller.scrollTop = 51 * 33 + 7
    fireEvent.scroll(view.scroller)
  })
  await act(async () => {
    model.branch(sub.path, { ...branch, expanded: true })
  })
  expect(view.scroller.scrollTop).toBe(91 * 33 + 7)
  await act(async () => {
    model.listing('/root', {
      ...listing,
      page: folder('/root', [...listing.page.children, file('/root/end.md')]),
    })
  })
  expect(view.scroller.scrollTop).toBe(91 * 33 + 7)
  await act(async () => {
    model.branch(sub.path, branch)
  })
  expect(view.scroller.scrollTop).toBe(51 * 33 + 7)
  await act(async () => {
    model.listing('/root', {
      ...listing,
      page: folder('/root', [file('/root/new.md'), ...listing.page.children]),
    })
  })
  expect(view.scroller.scrollTop).toBe(52 * 33 + 7)
})
it('uses left/right for expansion, entering children and returning to the parent', async () => {
  const model = new DirectoryRows('/root'),
    sub = folder('/root/sub')
  const listing = {
    page: folder('/root', [sub]),
    loading: false,
    error: null,
    more: vi.fn(),
    retry: vi.fn(),
  }
  model.listing('/root', listing)
  model.listing(sub.path, { ...listing, page: folder(sub.path, [file(`${sub.path}/a.md`)]) })
  const expand = (expanded: boolean) =>
    model.branch(sub.path, { expanded, expand, refresh: vi.fn() })
  expand(false)
  const view = setup(model),
    parent = view.getByRole('button', { name: 'sub' })
  act(() => parent.focus())
  await act(async () => {
    fireEvent.keyDown(parent, { key: 'ArrowRight' })
  })
  expect(parent).toHaveFocus()
  expect(parent).toHaveAttribute('aria-expanded', 'true')
  fireEvent.keyDown(parent, { key: 'ArrowRight' })
  expect(view.getByRole('button', { name: 'a.md' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
  expect(parent).toHaveFocus()
  await act(async () => {
    fireEvent.keyDown(parent, { key: 'ArrowLeft' })
  })
  expect(parent).toHaveAttribute('aria-expanded', 'false')
  expect(view.queryByRole('button', { name: 'a.md' })).not.toBeInTheDocument()
})
it('preserves the Recent section offset when a directory changes above the viewport', async () => {
  const model = new DirectoryRows('/root')
  const listing = {
    page: folder('/root', [file('/root/a.md')]),
    loading: false,
    error: null,
    more: vi.fn(),
    retry: vi.fn(),
  }
  model.listing('/root', listing)
  const view = setup(model)
  act(() => {
    view.scroller.scrollTop = 150
    fireEvent.scroll(view.scroller)
  })
  await act(async () => {
    model.listing('/root', {
      ...listing,
      page: folder('/root', [file('/root/a.md'), file('/root/b.md')]),
    })
  })
  expect(view.scroller.scrollTop).toBe(183)
})
it('bounds expanded rows, pins keyboard focus on scroll, and returns a removed child focus to its parent', async () => {
  const model = new DirectoryRows('/root')
  const sub = folder('/root/sub')
  model.listing('/root', {
    page: folder('/root', [sub, file('/root/end.md')]),
    loading: false,
    error: null,
    more: vi.fn(),
    retry: vi.fn(),
  })
  model.listing(sub.path, {
    page: folder(
      sub.path,
      Array.from({ length: 10000 }, (_, i) => file(`${sub.path}/${i}.md`)),
    ),
    loading: false,
    error: null,
    more: vi.fn(),
    retry: vi.fn(),
  })
  const branch = { expanded: true, expand: vi.fn(), refresh: vi.fn() }
  model.branch(sub.path, branch)
  const view = setup(model)
  expect(view.container.querySelectorAll('button').length).toBeLessThan(80)
  const first = view.getByRole('button', { name: '0.md' })
  act(() => first.focus())
  act(() => {
    view.scroller.scrollTop = 9000 * 33
    fireEvent.scroll(view.scroller)
  })
  expect(first).toHaveFocus()
  expect(model.getSnapshot()).toHaveLength(10002)
  expect(view.container.querySelectorAll('button').length).toBeLessThan(80)
  await act(async () => {
    model.branch(sub.path, { ...branch, expanded: false })
  })
  expect(view.getByRole('button', { name: 'sub' })).toHaveFocus()
  expect(model.getSnapshot()).toHaveLength(2)
})
