import {
  Editor,
  defaultValueCtx,
  parserCtx,
  rootCtx,
  schemaCtx,
  serializerCtx,
} from '@milkdown/core'
import { commonmark } from '@milkdown/preset-commonmark'
import { gfm } from '@milkdown/preset-gfm'
import { Schema, type Node as ProseNode, type NodeType } from '@milkdown/prose/model'
import { SerializerState, type RemarkParser } from '@milkdown/transformer'
import { afterEach, expect, it } from 'vitest'
import { unified } from 'unified'
import remarkStringify from 'remark-stringify'
import { miloEmptyTableCellSerializer } from './tableEmptyCellSerializer'
import { miloTableAlignmentSchema } from './tableAlignment'

let editor: Editor | undefined
let mount: HTMLElement | undefined
afterEach(async () => {
  await editor?.destroy()
  mount?.remove()
  editor = undefined
})

it('preserves complete upstream bytes for marks, references, nested lists, tables and whitespace', async () => {
  mount = document.body.appendChild(document.createElement('div'))
  editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, mount!)
      ctx.set(defaultValueCtx, '')
    })
    .use(commonmark)
    .use(gfm)
    .use(miloTableAlignmentSchema)
    .use(miloEmptyTableCellSerializer)
  await editor.create()
  editor.action((ctx) => {
    const parse = ctx.get(parserCtx)
    const serialize = ctx.get(serializerCtx)
    for (const source of [
      '**outer *overlap* end** then *em **strong** end* and ~~strike **bold**~~\n',
      '[Reference][shared] and **[linked][shared]**\n\n[shared]: https://example.com/a "Title"\n',
      '- outer **bold**\n  - nested `code`\n    1. deeper *em*\n\n> quote\n>\n> - item\n',
      '| Left | Right |\n| :--- | ---: |\n| **bold** | `code` |\n| | [link](https://example.com) |\n',
      '  leading\u00a0中文 and trailing  \nnext\n\n\tcode\n\n```text\n  preserve  \n\tindent\n```\n',
    ]) {
      const doc = parse(source)!
      const bytes = serialize(doc)
      expect(bytes).toMatchSnapshot()
      expect(serialize(doc)).toBe(bytes)
    }
    const schema = ctx.get(schemaCtx)
    const strong = schema.marks.strong.create()
    const emphasis = schema.marks.emphasis.create()
    const code = schema.marks.inlineCode.create()
    const link = schema.marks.link.create({ href: 'https://example.com', title: 'Title' })
    const text = (value: string, marks = [strong]) => schema.text(value, marks)
    const doc = schema.topNodeType.create(
      null,
      schema.nodes.paragraph.create(null, [
        text('a'),
        text('b', [strong, emphasis]),
        text('c'),
        text(' ', []),
        text('d', [emphasis]),
        text('e', [emphasis, strong]),
        text('f', [emphasis]),
        text('g', [link, code]),
        text('h', [link, code, strong]),
        text('i', [link, code]),
      ]),
    )
    expect(serialize(doc)).toMatchSnapshot()
    // Exercise mark priority as well as schema registration/match order.
    const previous = schema.marks.strong.spec.priority
    const priorityDoc = schema.topNodeType.create(
      null,
      schema.nodes.paragraph.create(null, [
        text('both', [strong, emphasis]),
        text('tail', [strong]),
      ]),
    )
    schema.marks.strong.spec.priority = 1
    expect(serialize(priorityDoc)).toMatchSnapshot()
    schema.marks.strong.spec.priority = 100
    expect(serialize(priorityDoc)).toMatchSnapshot()
    schema.marks.strong.spec.priority = previous
  })
})

function customPipeline() {
  const schema = new Schema({
    nodes: {
      doc: {
        content: 'paragraph*',
        toMarkdown: {
          match: (node: ProseNode) => node.type.name === 'doc',
          runner: (state: SerializerState, node: ProseNode) =>
            state.openNode('root').next(node.content),
        },
      },
      paragraph: {
        content: 'text*',
        attrs: { variant: { default: 'normal' } },
        toMarkdown: {
          match: (node: ProseNode) => node.type.name === 'paragraph',
          runner: (state: SerializerState, node: ProseNode) =>
            state.openNode('paragraph').next(node.content).closeNode(),
        },
      },
      text: {
        toMarkdown: {
          match: (node: ProseNode) => node.isText,
          runner: (state: SerializerState, node: ProseNode) =>
            state.addNode('text', undefined, node.text!),
        },
      },
    },
  })
  const remark = unified().use(remarkStringify) as unknown as RemarkParser
  const paragraph = (variant = 'normal') =>
    schema.nodes.paragraph.create({ variant }, schema.text('body'))
  const doc = (...nodes: ProseNode[]) => schema.topNodeType.create(null, nodes)
  return { schema, remark, paragraph, doc }
}

const rule = (value: string, match = (node: ProseNode) => node.type.name === 'paragraph') =>
  ({
    spec: {
      toMarkdown: {
        match,
        runner: (state: SerializerState) =>
          state.openNode('paragraph').addNode('text', undefined, value).closeNode(),
      },
    },
  }) as unknown as NodeType

it('runs custom predicates for each node and reads matcher replacements on every traversal', () => {
  const { schema, remark, paragraph, doc } = customPipeline()
  let calls = 0
  const selected = rule('special', (node) => {
    calls++
    return node.attrs.variant === 'special'
  })
  schema.nodes = { selected, ...schema.nodes }
  const serialize = SerializerState.create(schema, remark)
  const model = doc(paragraph(), paragraph('special'), paragraph())
  expect(serialize(model)).toBe('body\n\nspecial\n\nbody\n')
  expect(calls).toBe(6) // doc, three paragraphs, two text nodes, no hit cache
  selected.spec.toMarkdown.match = () => false
  expect(serialize(model)).toBe('body\n\nbody\n\nbody\n')
  schema.nodes = { earlier: rule('earlier'), ...schema.nodes }
  expect(serialize(model)).toBe('earlier\n\nearlier\n\nearlier\n')
  const state = new SerializerState(schema)
  state.next(model)
  expect(state.toString(remark)).toBe('earlier\n\nearlier\n\nearlier\n')
  schema.nodes = { ...schema.nodes, earlier: rule('replacement') }
  state.next(model)
  expect(state.toString(remark)).toBe('replacement\n\nreplacement\n\nreplacement\n')
})

it('retains object-spread overwrite and numeric/string enumeration order', () => {
  const { schema, remark, paragraph, doc } = customPipeline()
  const registry = {
    nodes: { same: rule('node'), ...schema.nodes },
    marks: { same: rule('mark'), later: rule('later') },
  } as unknown as Schema
  const serialize = SerializerState.create(registry, remark)
  expect(serialize(doc(paragraph()))).toBe('mark\n')
  registry.nodes = { '10': rule('ten'), ...registry.nodes, '2': rule('two') }
  expect(serialize(doc(paragraph()))).toBe('two\n')
})

it('keeps predicate errors and missing-match errors, and invalidates after an early exception', () => {
  const { schema, remark, paragraph, doc } = customPipeline()
  const failure = new Error('custom matcher failure')
  const first = rule('unused', () => {
    throw failure
  })
  schema.nodes = { first, ...schema.nodes }
  const serialize = SerializerState.create(schema, remark)
  expect(() => serialize(doc(paragraph()))).toThrow(failure)
  first.spec.toMarkdown.match = () => false
  expect(serialize(doc(paragraph()))).toBe('body\n')
  schema.nodes.doc.spec.toMarkdown.match = () => false
  expect(() => serialize(doc(paragraph()))).toThrowErrorMatchingSnapshot()
  const unsupported = { ...doc(), type: { name: 'unsupported' } } as unknown as ProseNode
  expect(() => serialize(unsupported)).toThrowErrorMatchingSnapshot()
  schema.nodes.doc.spec.toMarkdown.match = (node: ProseNode) => node.type.name === 'doc'
  expect(serialize(doc(paragraph()))).toBe('body\n')
})
