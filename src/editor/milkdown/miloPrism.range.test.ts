import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from '@milkdown/core'
import { commonmark } from '@milkdown/preset-commonmark'
import { Fragment } from '@milkdown/prose/model'
import { EditorState } from '@milkdown/prose/state'
import { DecorationSet } from '@milkdown/prose/view'
import { refractor } from 'refractor/core'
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
      const highlight = vi.spyOn(refractor, 'highlight')
      const editedParagraph = initial.apply(initial.tr.insertText('prefix ', 1))
      expect(highlight).not.toHaveBeenCalled()
      const compound = initial.apply(initial.tr.insertText('a', 1).insertText('b', 2))
      expect(highlight).not.toHaveBeenCalled()
      expectFreshHighlighting(compound)
      expectFreshHighlighting(editedParagraph)
      highlight.mockClear()
      const codePos = editedParagraph.doc.child(0).nodeSize + 1
      const editedCode = editedParagraph.apply(
        editedParagraph.tr.insertText('let', codePos, codePos + 5),
      )
      expect(highlight).toHaveBeenCalledTimes(1)
      expectFreshHighlighting(editedCode)
    },
  )
})

it('refreshes both keywords when a compound edit leaves the cursor outside the code blocks', async () => {
  await withPrism(
    '# 标题\n\n```javascript\nconst first = 1\n```\n\n```javascript\nconst second = 2\n```',
    (initial) => {
      const first = initial.doc.child(0).nodeSize + 1
      const second = first + initial.doc.child(1).nodeSize
      const result = initial.apply(initial.tr.insertText('x', second).insertText('x', first))
      expect(result.selection.eq(initial.selection)).toBe(true)
      expect(result.doc.child(1).textContent).toBe('xconst first = 1')
      expect(result.doc.child(2).textContent).toBe('xconst second = 2')
      const highlights = result.plugins[0].getState(result) as DecorationSet
      expect(highlights.find(first, first + 6)).toHaveLength(0)
      expect(highlights.find(second + 1, second + 7)).toHaveLength(0)
      expectFreshHighlighting(result)
    },
  )
})

it('keeps unchanged code highlighted across a whole-document replacement that edits only prose', async () => {
  await withPrism(
    'Paragraph\n\n```js\nconst code = 1\n```\n\n```js\nconst next = 2\n```',
    (initial) => {
      // Replace All prepares the next document and submits a single whole-document step.
      const prepared = initial.tr.insertText('new ', 1).doc
      const result = initial.apply(
        initial.tr.replaceWith(0, initial.doc.content.size, prepared.content),
      )
      expect(result.doc.eq(prepared)).toBe(true)
      expectFreshHighlighting(result)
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

it('matches fresh ranges across nested whole-token, empty and Unicode edits and attribute steps', async () => {
  const blocks = ['const', 'true', 'return'].map((s) => '> > ```js\n> > ' + s + '\n> > ```')
  await withPrism(blocks.join('\n> >\n'), (initial) => {
    const positions: number[] = []
    initial.doc.descendants((node, pos) => {
      if (node.type.name === 'code_block') positions.push(pos)
    })
    expect(positions).toHaveLength(3)
    const pos = positions[1]
    const start = pos + 1
    expect(initial.doc.resolve(start).depth).toBe(3)
    const original = initial.plugins[0].getState(initial) as DecorationSet
    expect(original.find(start, start + 4).map(({ from, to }) => [from, to])).toEqual([
      [start, start + 4],
    ])
    let state = initial
    for (const text of ['', 'const', '中😀', 'let x = "中文😀"', 'true']) {
      const end = start + state.doc.nodeAt(pos)!.content.size
      state = state.apply(state.tr.insertText(text, start, end))
      expect(state.doc.nodeAt(pos)?.textContent).toBe(text)
      expectFreshHighlighting(state)
    }
    expect(state.doc.eq(initial.doc)).toBe(true)
    for (const language of ['', 'javascript']) {
      state = state.apply(state.tr.setNodeAttribute(pos, 'language', language))
      expectFreshHighlighting(state)
    }
  })
})

it('uses each intermediate document for shifted edits, paste, reorder, split and join', async () => {
  await withPrism('Intro\n\n```js\nconst a = 1\n```\n\n```js\nlet b = 2\n```', (initial) => {
    const [intro, first, second] = [0, 1, 2].map((i) => initial.doc.child(i))
    const pos = intro.nodeSize
    const offset = '段落😀'.length
    const shifted = initial.apply(
      initial.tr.insertText('段落😀', 1).delete(pos + offset + 1, pos + offset + 2),
    )
    expect(shifted.doc.child(1).textContent).toBe('onst a = 1')
    expectFreshHighlighting(shifted)
    const swapped = initial.apply(
      initial.tr.delete(pos, initial.doc.content.size).insert(pos, [second, first]),
    )
    expectFreshHighlighting(swapped)
    const slice = swapped.doc.slice(pos, swapped.doc.content.size)
    const pasted = initial.apply(initial.tr.replace(pos, pos, slice).setMeta('paste', true))
    expect(pasted.doc.childCount).toBe(5)
    expectFreshHighlighting(pasted)
    const split = pasted.apply(pasted.tr.split(pos + 3))
    expect(split.doc.childCount).toBe(6)
    expectFreshHighlighting(split)
    const joined = split.apply(split.tr.join(pos + 4))
    expect(joined.doc.eq(pasted.doc)).toBe(true)
    expectFreshHighlighting(joined)
  })
})
