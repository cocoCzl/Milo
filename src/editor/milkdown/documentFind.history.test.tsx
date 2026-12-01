import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Editor, editorViewCtx } from '@milkdown/core'
import { redo, undo, undoDepth } from '@milkdown/prose/history'
import { TextSelection } from '@milkdown/prose/state'
import { MilkdownEditor } from './MilkdownEditor'
import { findKey, replaceFindMatches, setFindQuery } from './documentFind'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it.each([false, true])(
  'keeps ordinary typing on both sides of replacement separate and restores structure/selection (all=%s)',
  async (all) => {
    const make = Editor.make
    let editor: Editor
    vi.spyOn(Editor, 'make').mockImplementation(() => {
      editor = make()
      return editor
    })
    let ready = false
    render(
      <MilkdownEditor
        initialMarkdown={'# alpha\n\nalpha **alpha** [alpha](https://example.org)\n\nalpha tail\n'}
        onRegisterFlush={(flush) => {
          ready = flush !== null
        }}
      />,
    )
    await waitFor(() => expect(ready).toBe(true))
    const view = editor!.action((ctx) => ctx.get(editorViewCtx))
    const original = view.state.doc
    expect(undoDepth(view.state)).toBe(0)
    act(() => {
      view.dispatch(view.state.tr.insertText('BEFORE ', 1))
      setFindQuery(view, 'alpha')
    })
    await waitFor(() => expect(findKey.getState(view.state)?.matches.length).toBe(5))
    const before = view.state.doc
    const selection = view.state.selection
    const from = findKey.getState(view.state)!.matches.from(0)
    await act(async () => {
      expect(await replaceFindMatches(view, 'omega', all)).toBe(true)
    })
    const replaced = view.state.doc
    expect(undoDepth(view.state)).toBe(2)
    expect(replaced.child(0).type.name).toBe('heading')
    expect(replaced.child(1).child(1).marks[0].type.name).toBe('strong')
    expect(replaced.child(1).lastChild?.marks[0].attrs.href).toBe('https://example.org')
    act(() => {
      const pos = from + 'omega'.length
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)).insertText('AFTER'),
      )
    })
    const after = view.state.doc
    expect(undoDepth(view.state)).toBe(3)
    act(() => {
      expect(undo(view.state, view.dispatch)).toBe(true)
    })
    expect(view.state.doc.eq(replaced)).toBe(true)
    act(() => {
      expect(undo(view.state, view.dispatch)).toBe(true)
    })
    expect(view.state.doc.eq(before)).toBe(true)
    expect(view.state.selection.eq(selection)).toBe(true)
    act(() => {
      expect(undo(view.state, view.dispatch)).toBe(true)
    })
    expect(view.state.doc.eq(original)).toBe(true)
    for (const expected of [before, replaced, after]) {
      act(() => {
        expect(redo(view.state, view.dispatch)).toBe(true)
      })
      expect(view.state.doc.eq(expected)).toBe(true)
    }
  },
)
