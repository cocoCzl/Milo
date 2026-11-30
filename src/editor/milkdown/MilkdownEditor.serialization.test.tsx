import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as profile from '../../diagnostics/openProfile'
import { MilkdownEditor } from './MilkdownEditor'
import { Editor, editorViewCtx } from '@milkdown/core'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('skips equal rebuilt roots but invalidates for marks and new content, preserves exact original text, and resets on remount', async () => {
  const make = Editor.make
  let created: Editor
  vi.spyOn(Editor, 'make').mockImplementation(() => {
    created = make()
    return created
  })
  const measured = vi.spyOn(profile, 'measureRuntime')
  const count = () => measured.mock.calls.filter(([name]) => name === 'markdown-serialize').length
  const published = vi.fn()
  let flush: (() => boolean) | null = null
  const initial = 'Original paragraph\n\n* item with authored bullet\n'
  const props = {
    initialMarkdown: initial,
    onMarkdownChange: published,
    onRegisterFlush: (value: (() => boolean) | null) => {
      flush = value
    },
  }
  const rendered = render(<MilkdownEditor {...props} />)
  await waitFor(() => expect(flush).toBeTypeOf('function'))
  const pm = created!.action((ctx) => ctx.get(editorViewCtx))
  act(() => {
    pm.dispatch(pm.state.tr.insertText('X', 1))
    expect(flush?.()).toBe(true)
  })
  const first = published.mock.calls.at(-1)?.[0] as string
  expect(count()).toBe(1)
  const previousDoc = pm.state.doc
  act(() => {
    const rebuilt = pm.state.schema.nodeFromJSON(pm.state.doc.toJSON())
    pm.dispatch(pm.state.tr.replaceWith(0, pm.state.doc.content.size, rebuilt.content))
    expect(pm.state.doc).not.toBe(previousDoc)
    expect(pm.state.doc.eq(previousDoc)).toBe(true)
    expect(flush?.()).toBe(true)
  })
  expect(count()).toBe(1)
  expect(published.mock.calls.at(-1)?.[0]).toBe(first)
  act(() => {
    pm.dispatch(pm.state.tr.addMark(1, 2, pm.state.schema.marks.strong.create()))
    expect(flush?.()).toBe(true)
  })
  expect(count()).toBe(2)
  expect(published.mock.calls.at(-1)?.[0]).toContain('**X**')
  act(() => {
    pm.dispatch(pm.state.tr.insertText('Y', 2))
    expect(flush?.()).toBe(true)
  })
  expect(count()).toBe(3)
  expect(published.mock.calls.at(-1)?.[0]).toContain('Y')
  act(() => {
    pm.dispatch(pm.state.tr.setNodeMarkup(0, pm.state.schema.nodes.heading, { level: 2 }))
    expect(flush?.()).toBe(true)
  })
  expect(count()).toBe(4)
  expect(published.mock.calls.at(-1)?.[0]).toMatch(/^## /)
  rendered.rerender(
    <MilkdownEditor {...props} documentPath="/test/save-as.md" presentationMode="read" />,
  )
  act(() => {
    expect(flush?.()).toBe(true)
  })
  expect(count()).toBe(4)
  rendered.unmount()
  expect(flush).toBeNull()
  published.mockClear()
  const next = render(
    <MilkdownEditor {...props} editorId="reopened" initialMarkdown="Different original" />,
  )
  await waitFor(() => expect(flush).toBeTypeOf('function'))
  expect(next.container.querySelector('.ProseMirror')).toBeInTheDocument()
  const nextPM = created!.action((ctx) => ctx.get(editorViewCtx))
  act(() => {
    nextPM.dispatch(nextPM.state.tr.insertText('X', 1))
    expect(flush?.()).toBe(true)
  })
  expect(count()).toBe(5)
  expect(published.mock.calls.at(-1)?.[0]).toContain('XDifferent original')
})

it('reuses the last serialized content after undo to the original and redo, without retaining extra versions', async () => {
  const measured = vi.spyOn(profile, 'measureRuntime')
  const serializeCount = () =>
    measured.mock.calls.filter(([name]) => name === 'markdown-serialize').length
  const published = vi.fn()
  let flush: (() => boolean) | null = null
  const initial = 'Original paragraph\n\n* item with authored bullet\n'
  const view = render(
    <MilkdownEditor
      initialMarkdown={initial}
      onMarkdownChange={published}
      onRegisterFlush={(value) => {
        flush = value
      }}
    />,
  )
  await waitFor(() => expect(flush).toBeTypeOf('function'))
  const editor = view.container.querySelector<HTMLElement>('.ProseMirror')!
  const paragraph = editor.querySelector('p')!
  paragraph.textContent = 'Edited paragraph'
  fireEvent.input(paragraph, { data: 'Edited paragraph', inputType: 'insertText' })
  await waitFor(() => expect(editor).toHaveTextContent('Edited paragraph'))
  await act(async () => {
    await Promise.resolve()
    expect(flush?.()).toBe(true)
  })
  const saved = published.mock.calls.at(-1)?.[0] as string
  expect(saved).toContain('Edited paragraph')
  expect(serializeCount()).toBe(1)
  for (let cycle = 0; cycle < 3; cycle++) {
    fireEvent.keyDown(editor, { key: 'z', ctrlKey: true })
    await waitFor(() => expect(editor).toHaveTextContent('Original paragraph'))
    act(() => {
      expect(flush?.()).toBe(true)
    })
    expect(published.mock.calls.at(-1)?.[0]).toBe(initial)
    fireEvent.keyDown(editor, { key: 'z', ctrlKey: true, shiftKey: true })
    await waitFor(() => expect(editor).toHaveTextContent('Edited paragraph'))
    act(() => {
      expect(flush?.()).toBe(true)
    })
    expect(published.mock.calls.at(-1)?.[0]).toBe(saved)
  }
  expect(serializeCount()).toBe(1)
})
