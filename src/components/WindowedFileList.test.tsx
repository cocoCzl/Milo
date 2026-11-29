import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WindowedFileList } from './WindowedFileList'

const nodes = Array.from({ length: 10000 }, (_, index) => ({
  path: `/test/${index}.md`,
  name: `${index}.md`,
  isDirectory: false,
  children: [],
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
function setup() {
  const scroller = document.body.appendChild(document.createElement('div'))
  scroller.className = 'file-sidebar__body'
  Object.defineProperty(scroller, 'clientHeight', { value: 320 })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const index = Number(this.closest('[data-file-index]')?.getAttribute('data-file-index') ?? 0)
    return new DOMRect(
      0,
      this === scroller ? 0 : index * 32 - scroller.scrollTop,
      240,
      this.tagName === 'BUTTON' ? 32 : 320,
    )
  })
  const open = vi.fn()
  const props = { nodes, activeFile: null, depth: 0, onOpenFile: open }
  return {
    scroller,
    open,
    props,
    ...render(<WindowedFileList {...props} />, { container: scroller }),
  }
}
it('bounds ten thousand files and navigates the complete list with focus and position metadata', () => {
  const view = setup()
  expect(view.container.querySelectorAll('button').length).toBeLessThan(80)
  const first = view.getByRole('button', { name: '0.md' })
  act(() => first.focus())
  fireEvent.keyDown(first, { key: 'End' })
  const last = view.getByRole('button', { name: '9999.md' })
  expect(last).toHaveFocus()
  expect(last.closest('[role="listitem"]')).toHaveAttribute('aria-posinset', '10000')
  expect(last.closest('[role="listitem"]')).toHaveAttribute('aria-setsize', '10000')
  fireEvent.keyDown(last, { key: 'ArrowUp' })
  expect(view.getByRole('button', { name: '9998.md' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'Home' })
  expect(view.getByRole('button', { name: '0.md' })).toHaveFocus()
  fireEvent.keyDown(document.activeElement!, { key: 'PageDown' })
  expect(view.getByRole('button', { name: '10.md' })).toHaveFocus()
  fireEvent.click(document.activeElement!)
  expect(view.open).toHaveBeenCalledWith('/test/10.md')
})
it('pins a focused row during pointer scrolling and keeps scroll/focus on pagination append', () => {
  const view = setup()
  act(() => view.getByRole('button', { name: '0.md' }).focus())
  act(() => {
    view.scroller.scrollTop = 9000 * 32
    fireEvent.scroll(view.scroller)
  })
  expect(view.getByRole('button', { name: '0.md' })).toHaveFocus()
  expect(view.container.querySelectorAll('button').length).toBeLessThan(80)
  view.rerender(
    <WindowedFileList
      {...view.props}
      nodes={[...nodes, { ...nodes[0], name: 'next.md', path: '/test/next.md' }]}
    />,
  )
  expect(view.scroller.scrollTop).toBe(9000 * 32)
  expect(view.getByRole('button', { name: '0.md' })).toHaveFocus()
  const outside = document.body.appendChild(document.createElement('button'))
  act(() => outside.focus())
  expect(outside).toHaveFocus()
  expect(view.queryByRole('button', { name: '0.md' })).not.toBeInTheDocument()
  outside.remove()
})
