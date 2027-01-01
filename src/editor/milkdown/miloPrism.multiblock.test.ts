import { Editor, defaultValueCtx, editorViewCtx, rootCtx } from '@milkdown/core'
import { history } from '@milkdown/plugin-history'
import { commonmark } from '@milkdown/preset-commonmark'
import { closeHistory, redo, redoDepth, undo, undoDepth } from '@milkdown/prose/history'
import { EditorState, TextSelection } from '@milkdown/prose/state'
import { DecorationSet } from '@milkdown/prose/view'
import { refractor } from 'refractor/core'
import { expect, it, vi } from 'vitest'
import { miloPrism } from './miloPrism'

it.each(['heading', 'code_block'])(
  'refreshes both code blocks with the selection in a %s, including redo',
  async (parent) => {
    const host = document.body.appendChild(document.createElement('div'))
    const code = (name: string) => '```javascript\nconst ' + name + ' = 1\n```'
    const editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, host)
        ctx.set(defaultValueCtx, ['# Code', code('a'), code('b')].join('\n\n'))
      })
      .use(commonmark)
      .use(miloPrism)
      .use(history)
    try {
      await editor.create()
      const view = editor.action((ctx) => ctx.get(editorViewCtx))
      const starts: number[] = []
      view.state.doc.descendants((node, pos) => {
        if (node.type.name === 'code_block') starts.push(pos + 1)
      })
      expect(starts).toHaveLength(2)
      const original = view.state.doc
      const prism = view.state.plugins.find(
        (plugin) => plugin.getState(view.state) instanceof DecorationSet,
      )!
      const initial = prism.getState(view.state)
      const cursor = parent === 'heading' ? 1 : starts[0] + 2
      const check = (prefix: string, stage: string) => {
        const { state } = view
        const text = (css: string) =>
          Array.from(view.dom.querySelectorAll(css), (el) => el.textContent)
        const expected = ['a', 'b'].map((name) => prefix + 'const ' + name + ' = 1')
        expect(text('pre')).toEqual(expected)
        expect([state.doc.child(1).textContent, state.doc.child(2).textContent]).toEqual(expected)
        expect.soft(text('pre .token.keyword'), stage).toEqual(prefix ? [] : ['const', 'const'])
        const fresh = EditorState.create({ doc: state.doc, plugins: [prism] })
        expect(prism.getState(state).find()).toEqual(prism.getState(fresh).find())
        const pos = cursor + (parent === 'heading' ? 0 : prefix.length)
        expect(state.selection.eq(TextSelection.create(state.doc, pos))).toBe(true)
        expect([undoDepth(state), redoDepth(state)]).toEqual([
          prefix ? 1 : 0,
          stage === 'undo' ? 1 : 0,
        ])
      }
      view.dispatch(view.state.tr.setSelection(TextSelection.create(original, cursor)))
      expect(prism.getState(view.state)).toBe(initial)
      check('', 'before')
      const tr = closeHistory(view.state.tr).insertText('x', starts[1]).insertText('x', starts[0])
      view.dispatch(tr)
      expect(view.state.selection.$head.parent.type.name).toBe(parent)
      check('x', 'after')
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(view.state.doc.eq(original)).toBe(true)
      check('', 'undo')
      expect(redo(view.state, view.dispatch)).toBe(true)
      expect(view.state.doc.eq(tr.doc)).toBe(true)
      check('x', 'redo')
      view.dispatch(closeHistory(view.state.tr).delete(starts[0], starts[0] + 1))
      expect(Array.from(view.dom.querySelectorAll('pre'), (el) => el.textContent)).toEqual([
        'const a = 1',
        'xconst b = 1',
      ])
      expect(
        Array.from(view.dom.querySelectorAll('pre .token.keyword'), (el) => el.textContent),
      ).toEqual(['const'])
      const fresh = EditorState.create({ doc: view.state.doc, plugins: [prism] })
      expect(prism.getState(view.state).find()).toEqual(prism.getState(fresh).find())
      expect(undoDepth(view.state)).toBe(2)
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(view.state.doc.eq(tr.doc)).toBe(true)
    } finally {
      await editor.destroy(true)
      host.remove()
    }
  },
)

it('only highlights the edited block when undo and redo contain multiple text steps', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const blocks = Array.from({ length: 6 }, (_, i) => '```javascript\nconst n' + i + ' = 1\n```')
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, host)
      ctx.set(defaultValueCtx, blocks.join('\n\n'))
    })
    .use(commonmark)
    .use(miloPrism)
    .use(history)
  try {
    await editor.create()
    const view = editor.action((ctx) => ctx.get(editorViewCtx))
    const prism = view.state.plugins.find(
      (plugin) => plugin.getState(view.state) instanceof DecorationSet,
    )!
    const original = view.state.doc
    const start = original.child(0).nodeSize + 1
    view.dispatch(view.state.tr.setSelection(TextSelection.create(original, start)))
    view.dispatch(closeHistory(view.state.tr).insertText('x').setTime(1000))
    view.dispatch(view.state.tr.insertText('y').setTime(1100))
    view.dispatch(view.state.tr.delete(start + 1, start + 2).setTime(1200))
    const typed = view.state.doc
    expect(typed.child(1).textContent).toBe('xconst n1 = 1')
    expect(undoDepth(view.state)).toBe(1)

    const highlight = vi.spyOn(refractor, 'highlight')
    const checkHistory = (command: typeof undo, prefix: string) => {
      highlight.mockClear()
      let steps = 0
      expect(
        command(view.state, (tr) => {
          steps = tr.steps.length
          view.dispatch(tr)
        }),
      ).toBe(true)
      expect(steps).toBeGreaterThan(1)
      const state = view.state
      expect(state.doc.eq(prefix ? typed : original)).toBe(true)
      expect(state.selection.eq(TextSelection.create(state.doc, start + prefix.length))).toBe(true)
      expect(view.dom.querySelectorAll('pre .token.keyword')).toHaveLength(prefix ? 5 : 6)
      expect.soft(highlight).toHaveBeenCalledTimes(1)
      const fresh = EditorState.create({ doc: state.doc, plugins: [prism] })
      expect(prism.getState(state).find()).toEqual(prism.getState(fresh).find())
    }
    checkHistory(undo, '')
    checkHistory(redo, 'x')
  } finally {
    vi.restoreAllMocks()
    await editor.destroy(true)
    host.remove()
  }
})
