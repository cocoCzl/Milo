import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from '@milkdown/core'
import { commonmark } from '@milkdown/preset-commonmark'
import { Fragment } from '@milkdown/prose/model'
import { EditorState } from '@milkdown/prose/state'
import { DecorationSet } from '@milkdown/prose/view'
import { expect, it, vi } from 'vitest'
import { miloPrism } from './miloPrism'

async function withPrism(markdown: string, check: (state: EditorState) => void) {
  const host = document.body.appendChild(document.createElement('div'))
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, host)
      ctx.set(defaultValueCtx, markdown)
    })
    .use(commonmark)
    .use(miloPrism)
  try {
    await editor.create()
    const view = editor.action((ctx) => ctx.get(editorViewCtx))
    const plugin = view.state.plugins.find(
      (plugin) => plugin.getState(view.state) instanceof DecorationSet,
    )!
    expect(plugin).toBeDefined()
    check(EditorState.create({ schema: view.state.schema, doc: view.state.doc, plugins: [plugin] }))
  } finally {
    vi.restoreAllMocks()
    await editor.destroy(true)
    host.remove()
  }
}
function expectFreshHighlighting(state: EditorState) {
  const [plugin] = state.plugins
  const fresh = EditorState.create({ schema: state.schema, doc: state.doc, plugins: [plugin] })
  expect(plugin.getState(state).eq(plugin.getState(fresh))).toBe(true)
}

it('does not rescan a 10,000-line unchanged tail for insertion, deletion or text replacement', async () => {
  const code = 'const value = "中文"; // comment\n'.repeat(10000).trimEnd()
  await withPrism('```ts\n' + code + '\n```', (initial) => {
    const scan = vi.spyOn(Fragment.prototype, 'findDiffEnd')
    let state = initial.apply(initial.tr.insertText('X', 1))
    expect(state.doc.firstChild!.textContent).toBe('X' + code)
    state = state.apply(state.tr.insertText('YZ', 1, 2))
    expect(state.doc.firstChild!.textContent).toBe('YZ' + code)
    state = state.apply(state.tr.delete(1, 3))
    expect(state.doc.eq(initial.doc)).toBe(true)
    expect(scan).not.toHaveBeenCalled()
    expectFreshHighlighting(state)
  })
})

it('maps other highlighted blocks correctly after a text edit and matches a full fresh pass', async () => {
  await withPrism(
    'Paragraph\n\n```ts\nconst first = 1\n```\n\n```ts\nconst second = 2\n```',
    (initial) => {
      const editedParagraph = initial.apply(initial.tr.insertText('prefix ', 1))
      expectFreshHighlighting(editedParagraph)
      const codePos = editedParagraph.doc.child(0).nodeSize + 1
      const editedCode = editedParagraph.apply(
        editedParagraph.tr.insertText('let', codePos, codePos + 5),
      )
      expectFreshHighlighting(editedCode)
    },
  )
})

it('preserves full-diff behavior for structural, language and compound transactions', async () => {
  await withPrism(
    '```ts\nconst first = 1\n```\n\nParagraph\n\n```ts\nconst second = 2\n```',
    (initial) => {
      const language = initial.apply(initial.tr.setNodeMarkup(0, undefined, { language: '' }))
      expectFreshHighlighting(language)
      const compound = initial.apply(initial.tr.insertText('X', 1).insertText('Y', 2))
      expectFreshHighlighting(compound)
      const paragraph = initial.schema.nodes.paragraph.create(null, initial.schema.text('plain'))
      const structure = initial.apply(
        initial.tr.replaceWith(0, initial.doc.child(0).nodeSize, paragraph),
      )
      expectFreshHighlighting(structure)
    },
  )
})
