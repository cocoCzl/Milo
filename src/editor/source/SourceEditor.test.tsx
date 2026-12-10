import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { SourceEditor } from './SourceEditor'
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
const sourceProps = {
  active: true,
  text: 'Alpha alpha',
  label: 'Source',
  findLabel: 'Find',
  onChange: vi.fn(),
  onComposition: vi.fn(),
  onRegisterFlush: vi.fn(),
}
it('does not mirror owned publications into the native textarea default value', () => {
  const writeDefault = vi.spyOn(HTMLTextAreaElement.prototype, 'defaultValue', 'set')
  function Session() {
    const [text, publish] = useState('alpha')
    return <SourceEditor {...sourceProps} text={text} onChange={publish} />
  }
  const view = render(<Session />)
  const field = view.getByRole('textbox', { name: 'Source' }) as HTMLTextAreaElement
  writeDefault.mockClear()
  for (const value of ['o', 'om', 'omega']) {
    fireEvent.input(field, { target: { value } })
    expect(field.value).toBe(value)
    // Updating defaultValue after each input fragments Chromium's native undo
    // grouping. The browser regression verifies actual Undo, not jsdom history.
    expect(field.defaultValue).toBe('alpha')
    expect(writeDefault).not.toHaveBeenCalled()
    expect(view.getByRole('textbox', { name: 'Source' })).toBe(field)
  }
})
it.each(['native', 'keyboard'])(
  'refocuses and selects the existing source query via %s Find',
  (via) => {
    const view = render(<SourceEditor {...sourceProps} />)
    const find = () => {
      if (via === 'native') window.dispatchEvent(new Event('milo:find'))
      else fireEvent.keyDown(window, { key: 'f', metaKey: true })
    }
    act(find)
    const query = view.getByRole('textbox', { name: 'Find' }) as HTMLInputElement
    expect(query).toHaveFocus()
    fireEvent.change(query, { target: { value: 'alpha' } })
    const source = view.getByRole('textbox', { name: 'Source' })
    act(() => source.focus())
    act(find)
    expect(query).toHaveValue('alpha')
    expect(query).toHaveFocus()
    expect([query.selectionStart, query.selectionEnd]).toEqual([0, 5])
    // A command with no state change still has to restore focus each time.
    act(() => source.focus())
    act(find)
    expect(query).toHaveFocus()
    expect(query).toHaveValue('alpha')
  },
)
it.each(['Escape', 'button'])(
  'reopens a closed source Find with a focused empty query after %s',
  (via) => {
    const view = render(<SourceEditor {...sourceProps} />)
    act(() => {
      window.dispatchEvent(new Event('milo:find'))
    })
    fireEvent.change(view.getByRole('textbox', { name: 'Find' }), { target: { value: 'alpha' } })
    if (via === 'Escape')
      fireEvent.keyDown(view.getByRole('textbox', { name: 'Find' }), { key: 'Escape' })
    else fireEvent.click(view.getByRole('button', { name: 'Close find' }))
    expect(view.queryByRole('textbox', { name: 'Find' })).not.toBeInTheDocument()
    expect(view.getByRole('textbox', { name: 'Source' })).toHaveFocus()
    act(() => {
      window.dispatchEvent(new Event('milo:find'))
    })
    expect(view.getByRole('textbox', { name: 'Find' })).toHaveValue('')
    expect(view.getByRole('textbox', { name: 'Find' })).toHaveFocus()
  },
)
it('does not refocus or clear an open query during composition or pending settlement', async () => {
  vi.useFakeTimers()
  const view = render(<SourceEditor {...sourceProps} />)
  act(() => {
    window.dispatchEvent(new Event('milo:find'))
  })
  const query = view.getByRole('textbox', { name: 'Find' })
  fireEvent.change(query, { target: { value: 'alpha' } })
  const source = view.getByRole('textbox', { name: 'Source' })
  act(() => source.focus())
  fireEvent.compositionStart(source)
  for (const phase of ['composing', 'pending']) {
    if (phase === 'pending') fireEvent.compositionEnd(source)
    act(() => {
      window.dispatchEvent(new Event('milo:find'))
    })
    fireEvent.keyDown(source, { key: 'f', metaKey: true })
    expect(source).toHaveFocus()
    expect(query).toHaveValue('alpha')
  }
  await act(async () => vi.advanceTimersByTimeAsync(100))
  expect(source).toHaveFocus()
  act(() => {
    window.dispatchEvent(new Event('milo:find'))
  })
  expect(query).toHaveFocus()
  expect(query).toHaveValue('alpha')
})
it('defers native Find until source composition has settled', async () => {
  vi.useFakeTimers()
  const view = render(
    <SourceEditor
      active
      text="Original"
      label="Source"
      findLabel="Find"
      onChange={vi.fn()}
      onComposition={vi.fn()}
      onRegisterFlush={vi.fn()}
    />,
  )
  const field = view.getByRole('textbox', { name: 'Source' })
  fireEvent.compositionStart(field)
  act(() => {
    window.dispatchEvent(new Event('milo:find'))
  })
  expect(view.queryByRole('textbox', { name: 'Find' })).not.toBeInTheDocument()
  fireEvent.compositionEnd(field)
  act(() => {
    window.dispatchEvent(new Event('milo:find'))
  })
  expect(view.queryByRole('textbox', { name: 'Find' })).not.toBeInTheDocument()
  await act(async () => vi.advanceTimersByTimeAsync(100))
  act(() => {
    window.dispatchEvent(new Event('milo:find'))
  })
  expect(view.getByRole('textbox', { name: 'Find' })).toHaveFocus()
  expect(field).toHaveValue('Original')
})
it('recovers a missed source compositionend only on explicit non-composition input', async () => {
  vi.useFakeTimers()
  const change = vi.fn(),
    composition = vi.fn()
  let flush: (() => boolean) | null = null
  const view = render(
    <SourceEditor
      active
      text="Before"
      label="Source"
      findLabel="Find"
      onChange={change}
      onComposition={composition}
      onRegisterFlush={(fn) => {
        flush = fn
      }}
    />,
  )
  const field = view.getByRole('textbox')
  fireEvent.compositionStart(field)
  fireEvent.input(field, {
    target: { value: 'preedit' },
    inputType: 'insertCompositionText',
    isComposing: true,
  })
  fireEvent.blur(field)
  fireEvent.focus(field)
  await act(async () => vi.advanceTimersByTimeAsync(100))
  expect(flush!()).toBe(false)
  expect(change).not.toHaveBeenCalled()
  fireEvent.input(field, {
    target: { value: 'Before confirmed' },
    inputType: 'insertText',
    isComposing: false,
  })
  expect(flush!()).toBe(false)
  await act(async () => vi.advanceTimersByTimeAsync(80))
  expect(flush!()).toBe(true)
  expect(change).toHaveBeenLastCalledWith('Before confirmed')
  expect(composition).toHaveBeenLastCalledWith({ phase: 'settled', markdown: 'Before confirmed' })
})
it('leaves unchanged CRLF/front matter text untouched and publishes exact edited source', () => {
  const change = vi.fn()
  let flush: (() => boolean) | null = null
  const source = '---\r\nname: 中文\r\n---\r\n\r\n- original\r\n'
  const view = render(
    <SourceEditor
      active
      text={source}
      label="Source"
      findLabel="Find"
      onChange={change}
      onComposition={vi.fn()}
      onRegisterFlush={(fn) => {
        flush = fn
      }}
    />,
  )
  expect(flush!()).toBe(true)
  expect(change).not.toHaveBeenCalled()
  fireEvent.input(view.getByRole('textbox', { name: 'Source' }), {
    target: { value: '---\nname: edited\n---\n\n- original\n' },
  })
  expect(change).toHaveBeenLastCalledWith('---\nname: edited\n---\n\n- original\n')
})
it('withholds preedit from saves and settles only after stable final input', async () => {
  vi.useFakeTimers()
  const change = vi.fn(),
    composition = vi.fn()
  let flush: (() => boolean) | null = null
  const view = render(
    <SourceEditor
      active
      text=""
      label="Source"
      findLabel="Find"
      onChange={change}
      onComposition={composition}
      onRegisterFlush={(fn) => {
        flush = fn
      }}
    />,
  )
  const field = view.getByRole('textbox')
  fireEvent.compositionStart(field)
  fireEvent.input(field, { target: { value: 'zhong' } })
  expect(flush!()).toBe(false)
  expect(change).not.toHaveBeenCalled()
  fireEvent.compositionEnd(field)
  await act(async () => {
    vi.advanceTimersByTime(20)
  })
  fireEvent.input(field, { target: { value: '中文' } })
  expect(flush!()).toBe(false)
  await act(async () => {
    vi.advanceTimersByTime(80)
  })
  expect(change).toHaveBeenCalledExactlyOnceWith('中文')
  expect(composition).toHaveBeenLastCalledWith({ phase: 'settled', markdown: '中文' })
  expect(flush!()).toBe(true)
})
it('counts literal Unicode case matches and refreshes results without taking query focus', () => {
  const view = render(<SourceEditor {...sourceProps} text={'K k K .* 中文\n中文'} />)
  act(() => {
    window.dispatchEvent(new Event('milo:find'))
  })
  const query = view.getByRole('textbox', { name: 'Find' })
  fireEvent.change(query, { target: { value: 'k' } })
  expect(view.getByRole('status')).toHaveTextContent('1 / 1')
  fireEvent.click(view.getByRole('button', { name: 'Match case' }))
  expect(view.getByRole('status')).toHaveTextContent('1 / 3')
  fireEvent.change(query, { target: { value: '.*' } })
  expect(view.getByRole('status')).toHaveTextContent('1 / 1')
  fireEvent.change(query, { target: { value: 'missing' } })
  expect(view.getByRole('status')).toHaveTextContent('No results')
  expect(view.getByRole('button', { name: 'Next match' })).toBeDisabled()
  fireEvent.change(query, { target: { value: '中文' } })
  const field = view.getByRole('textbox', { name: 'Source' }) as HTMLTextAreaElement
  fireEvent.input(field, { target: { value: '中文' } })
  expect(view.getByRole('status')).toHaveTextContent('1 / 1')
})

it.each(['metaKey', 'ctrlKey'] as const)(
  'does not steal Focus Mode or Alt-modified Find from Source (%s)',
  (modifier) => {
    const view = render(<SourceEditor {...sourceProps} />)
    for (const flags of [{ shiftKey: true }, { altKey: true }, { repeat: true }]) {
      fireEvent.keyDown(window, { key: 'f', [modifier]: true, ...flags })
      expect(view.queryByRole('textbox', { name: 'Find' })).not.toBeInTheDocument()
    }
    fireEvent.keyDown(window, { key: 'f', [modifier]: true })
    expect(view.getByRole('textbox', { name: 'Find' })).toHaveFocus()
  },
)
