import { measureRuntime, profileDocument } from '../../diagnostics/openProfile'
import { prismConfig } from '@milkdown/plugin-prism'
import { findChildren } from '@milkdown/prose'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@milkdown/prose/state'
import { ReplaceStep } from '@milkdown/prose/transform'
import type { Node } from '@milkdown/prose/model'
import { Decoration, DecorationSet } from '@milkdown/prose/view'
import { $prose } from '@milkdown/utils'
import { refractor, type Refractor } from 'refractor/core'

type HighlightNode = {
  type: string
  value?: string
  children?: HighlightNode[]
  properties?: { className?: string[] }
}

type HighlightedLeaf = { text: string; className: string[] }

function flattenHighlightedNodes(
  nodes: HighlightNode[],
  className: string[] = [],
): HighlightedLeaf[] {
  return nodes.flatMap((node) =>
    node.type === 'element'
      ? flattenHighlightedNodes(node.children ?? [], [
          ...className,
          ...(node.properties?.className ?? []),
        ])
      : [{ text: node.value ?? '', className }],
  )
}

// Bound synchronous tokenization and decoration DOM. Large blocks remain fully
// editable plain code, with language metadata and content DOM unchanged.
export const MAX_HIGHLIGHT_CODE_UNITS = 16_384
// Refractor's JS/TS patterns can backtrack quadratically on a long unbroken
// identifier even below the total-block budget. Check lines before tokenizing.
export const MAX_HIGHLIGHT_LINE_CODE_UNITS = 1_000

export function withinHighlightBudget(node: Node) {
  if (node.content.size > MAX_HIGHLIGHT_CODE_UNITS) return false
  const text = node.textContent
  let lineStart = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 || text.charCodeAt(i) === 13) lineStart = i + 1
    else if (i - lineStart + 1 > MAX_HIGHLIGHT_LINE_CODE_UNITS) return false
  }
  return true
}

function blockDecorations(node: Node, position: number, instance: Refractor) {
  if (!withinHighlightBudget(node)) return []
  const language = node.attrs.language ?? ''
  if (!language || !instance.listLanguages().includes(language)) return []

  let from = position + 1
  return flattenHighlightedNodes(
    measureRuntime('code-highlight', () => instance.highlight(node.textContent, language))
      .children as HighlightNode[],
  ).flatMap(({ text, className }) => {
    const to = from + text.length
    from = to
    return className.length
      ? [Decoration.inline(to - text.length, to, { class: className.join(' ') })]
      : []
  })
}

function changedCodeBlock(transaction: Transaction, previous: EditorState, next: EditorState) {
  const [step] = transaction.steps
  // A closed, single text replacement already states its exact bounds. Avoid
  // scanning the unchanged tail of a large code block to rediscover them.
  // Structural, marked multi-fragment and compound changes keep the full diff.
  if (
    transaction.steps.length === 1 &&
    step instanceof ReplaceStep &&
    step.slice.openStart === 0 &&
    step.slice.openEnd === 0 &&
    (step.slice.content.childCount === 0 ||
      (step.slice.content.childCount === 1 && step.slice.content.firstChild?.isText))
  ) {
    const oldFrom = previous.doc.resolve(step.from)
    const oldTo = previous.doc.resolve(step.to)
    const from = next.doc.resolve(step.from)
    const to = next.doc.resolve(step.from + step.slice.size)
    if (
      oldFrom.sameParent(oldTo) &&
      from.sameParent(to) &&
      from.parent.isTextblock &&
      from.parent.type === oldFrom.parent.type
    )
      return { node: from.parent, pos: from.before(from.depth) }
  }
  const from = previous.doc.content.findDiffStart(next.doc.content)
  if (from == null) return null
  const diff = previous.doc.content.findDiffEnd(next.doc.content)
  if (!diff) return null
  const to = Math.max(diff.b, from)
  const $from = next.doc.resolve(from)
  const $to = next.doc.resolve(to)
  if (!$from.sameParent($to) || !$from.parent.isTextblock) return null
  return { node: $from.parent, pos: $from.before($from.depth) }
}

function decorations(doc: Node, name: string, instance: Refractor) {
  return profileDocument(doc, 'code-highlight', () => {
    const entries = findChildren((node) => node.type.name === name)(doc)
    const ranges = entries.flatMap(({ node, pos }) => blockDecorations(node, pos, instance))
    return DecorationSet.create(doc, ranges)
  })
}

const miloPrismPlugin = $prose((ctx) => {
  const { configureRefractor } = ctx.get(prismConfig.key)
  const instance = configureRefractor(refractor) ?? refractor
  const name = 'code_block'

  return new Plugin({
    key: new PluginKey('MILO_PRISM'),
    state: {
      init: (_, { doc }) => decorations(doc, name, instance),
      apply: (transaction, decorationSet, oldState, state) => {
        if (!transaction.docChanged) return decorationSet
        const edited = changedCodeBlock(transaction, oldState, state)
        if (edited) {
          const mapped = decorationSet.map(transaction.mapping, transaction.doc)
          if (edited.node.type.name !== name) return mapped
          const from = edited.pos
          const to = from + edited.node.nodeSize
          return mapped
            .remove(mapped.find(from + 1, to - 1))
            .add(transaction.doc, blockDecorations(edited.node, from, instance))
        }

        const codeBlock = state.selection.$head.parent.type.name === name
        const previousCodeBlock = oldState.selection.$head.parent.type.name === name
        const codeBlocksChanged = (() => {
          const oldNodes = findChildren((node) => node.type.name === name)(oldState.doc)
          const newNodes = findChildren((node) => node.type.name === name)(state.doc)
          return (
            oldNodes.length !== newNodes.length ||
            oldNodes.some(
              (entry, index) => entry.node.attrs.language !== newNodes[index]?.node.attrs.language,
            ) ||
            transaction.steps.some((step) => {
              // ProseMirror's abstract Step omits the range fields exposed by
              // concrete replacement steps. Keep this assertion at that library
              // boundary, then capture and narrow both optional values locally.
              const { from, to } = step as unknown as { from?: number; to?: number }
              return (
                from !== undefined &&
                to !== undefined &&
                oldNodes.some((entry) => entry.pos >= from && entry.pos + entry.node.nodeSize <= to)
              )
            })
          )
        })()

        return codeBlock || previousCodeBlock || codeBlocksChanged
          ? decorations(transaction.doc, name, instance)
          : decorationSet.map(transaction.mapping, transaction.doc)
      },
    },
    props: {
      decorations(state) {
        return this.getState(state)
      },
    },
  })
})

export const miloPrism = [miloPrismPlugin, prismConfig]
