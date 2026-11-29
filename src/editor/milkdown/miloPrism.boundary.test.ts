import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from '@milkdown/core'
import { commonmark } from '@milkdown/preset-commonmark'
import { history } from '@milkdown/plugin-history'
import { undo, redo, closeHistory } from '@milkdown/prose/history'
import { expect, it } from 'vitest'
import { MAX_HIGHLIGHT_CODE_UNITS, MAX_HIGHLIGHT_LINE_CODE_UNITS, miloPrism } from './miloPrism'

it('crosses the highlight budget in both directions, preserves history and responds to language changes', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const line = 'const value = 1;\n'
  const code =
    line.repeat(Math.floor(MAX_HIGHLIGHT_CODE_UNITS / line.length)) +
    'x'.repeat(MAX_HIGHLIGHT_CODE_UNITS % line.length)
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, host)
      ctx.set(defaultValueCtx, '```ts\n' + code + '\n```')
    })
    .use(commonmark)
    .use(miloPrism)
    .use(history)
  try {
    await editor.create()
    const view = editor.action((ctx) => ctx.get(editorViewCtx))
    const original = view.state.doc
    const pre = view.dom.querySelector('pre')
    const highlighted = () => view.dom.querySelectorAll('.token').length
    expect(view.state.doc.firstChild?.textContent.length).toBe(MAX_HIGHLIGHT_CODE_UNITS)
    expect(highlighted()).toBeGreaterThan(0)
    view.dispatch(closeHistory(view.state.tr).insertText('x', 1))
    expect(view.state.doc.firstChild?.textContent.length).toBe(MAX_HIGHLIGHT_CODE_UNITS + 1)
    expect(highlighted()).toBe(0)
    expect(view.dom.querySelector('pre')).toBe(pre)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(view.state.doc.eq(original)).toBe(true)
    expect(highlighted()).toBeGreaterThan(0)
    expect(redo(view.state, view.dispatch)).toBe(true)
    expect(highlighted()).toBe(0)
    view.dispatch(
      closeHistory(view.state.tr).setNodeMarkup(0, undefined, { language: 'javascript' }),
    )
    expect(highlighted()).toBe(0)
    view.dispatch(closeHistory(view.state.tr).delete(1, 3))
    expect(view.state.doc.firstChild?.textContent.length).toBe(MAX_HIGHLIGHT_CODE_UNITS - 1)
    expect(highlighted()).toBeGreaterThan(0)
    view.dispatch(closeHistory(view.state.tr).setNodeMarkup(0, undefined, { language: '' }))
    expect(highlighted()).toBe(0)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(view.state.doc.firstChild?.attrs.language).toBe('javascript')
    expect(highlighted()).toBeGreaterThan(0)
    view.dispatch(
      closeHistory(view.state.tr).setNodeMarkup(0, undefined, { language: 'typescript' }),
    )
    expect(highlighted()).toBeGreaterThan(0)
    expect(view.state.doc.textContent).toBe(code.slice(1))
  } finally {
    await editor.destroy(true)
    host.remove()
  }
})

it('drops long-line tokenization below the total budget and restores it through edits, language and undo', async () => {
  const host = document.body.appendChild(document.createElement('div'))
  const prefix = 'const value = 1; '
  const code = prefix + 'x'.repeat(MAX_HIGHLIGHT_LINE_CODE_UNITS - prefix.length)
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, host)
      ctx.set(defaultValueCtx, '```ts\n' + code + '\n```')
    })
    .use(commonmark)
    .use(miloPrism)
    .use(history)
  try {
    await editor.create()
    const view = editor.action((ctx) => ctx.get(editorViewCtx))
    const pre = view.dom.querySelector('pre')
    const tokens = () => view.dom.querySelectorAll('.token').length
    expect(tokens()).toBeGreaterThan(0)
    view.dispatch(closeHistory(view.state.tr).insertText('x', 1))
    expect(view.state.doc.textContent.length).toBe(MAX_HIGHLIGHT_LINE_CODE_UNITS + 1)
    expect(tokens()).toBe(0)
    expect(view.dom.querySelector('pre')).toBe(pre)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(tokens()).toBeGreaterThan(0)
    expect(redo(view.state, view.dispatch)).toBe(true)
    expect(tokens()).toBe(0)
    view.dispatch(
      closeHistory(view.state.tr).setNodeMarkup(0, undefined, { language: 'javascript' }),
    )
    expect(tokens()).toBe(0)
    view.dispatch(closeHistory(view.state.tr).delete(1, 3))
    expect(tokens()).toBeGreaterThan(0)
    view.dispatch(closeHistory(view.state.tr).setNodeMarkup(0, undefined, { language: '' }))
    expect(tokens()).toBe(0)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(tokens()).toBeGreaterThan(0)
    expect(view.state.doc.textContent).toBe(code.slice(1))
  } finally {
    await editor.destroy(true)
    host.remove()
  }
})
