import { Editor, rootCtx, defaultValueCtx, editorViewCtx, editorStateCtx } from '@milkdown/core'
import { commonmark } from '@milkdown/preset-commonmark'
import { history } from '@milkdown/plugin-history'
import { undo, redo } from '@milkdown/prose/history'
import { expect, it, vi } from 'vitest'

it('releases the owned view and plugin views exactly once through Milkdown destroy', async () => {
  const root = document.body.appendChild(document.createElement('div'))
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root)
      ctx.set(defaultValueCtx, 'Original')
    })
    .use(commonmark)
    .use(history)
  await editor.create()
  const view = editor.action((ctx) => ctx.get(editorViewCtx))
  const destroy = vi.spyOn(view, 'destroy')
  view.dispatch(view.state.tr.insertText(' Changed', 9))
  expect(editor.action((ctx) => ctx.get(editorStateCtx))).toBe(view.state)
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(redo(view.state, view.dispatch)).toBe(true)
  await editor.destroy(true)
  expect(view.isDestroyed).toBe(true)
  expect(destroy).toHaveBeenCalledTimes(1)
  expect(root.childElementCount).toBe(0)
  await editor.destroy(true)
  expect(destroy).toHaveBeenCalledTimes(1)
  root.remove()
})

it('transferred plugin state still updates the original Milkdown context', async () => {
  const root = document.body.appendChild(document.createElement('div'))
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root)
      ctx.set(defaultValueCtx, 'Original')
    })
    .use(commonmark)
    .use(history)
  let replacement: import('@milkdown/prose/view').EditorView | undefined
  try {
    await editor.create()
    const original = editor.action((ctx) => ctx.get(editorViewCtx))
    original.dispatch(original.state.tr.insertText(' Changed', 9))
    const saved = original.state
    original.destroy()
    const { EditorView } = await import('@milkdown/prose/view')
    replacement = new EditorView(root, { state: saved })
    replacement.dispatch(replacement.state.tr.insertText('!', 1))
    expect(editor.action((ctx) => ctx.get(editorStateCtx))).toBe(replacement.state)
    expect(editor.action((ctx) => ctx.get(editorViewCtx))).toBe(original)
    expect(original.state).toBe(saved)
    expect(undo(replacement.state, replacement.dispatch)).toBe(true)
    await editor.destroy(true)
    expect(replacement.isDestroyed).toBe(false)
  } finally {
    replacement?.destroy()
    await editor.destroy(true)
    root.remove()
  }
})
