import { measureRuntime, profileDocument } from '../../diagnostics/openProfile'
import { prismConfig } from '@milkdown/plugin-prism'
import { findChildren } from '@milkdown/prose'
import { Plugin, PluginKey, type Transaction } from '@milkdown/prose/state'
import {
  AddMarkStep,
  Mapping,
  RemoveMarkStep,
  ReplaceStep,
  StepMap,
} from '@milkdown/prose/transform'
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

// Undo and redo can group several replacements. Check each one against
// its own before/after documents before invalidating just one text block.
function singleBlockTextEdit(transaction: Transaction) {
  let edited: { node: Node; oldBlock: Node; pos: number } | null = null
  for (let i = 0; i < transaction.steps.length; i++) {
    const step = transaction.steps[i]
    if (
      !(step instanceof ReplaceStep) ||
      step.slice.openStart !== 0 ||
      step.slice.openEnd !== 0 ||
      step.slice.content.childCount > 1 ||
      (step.slice.content.firstChild && !step.slice.content.firstChild.isText)
    )
      return null

    const before = transaction.docs[i]
    const after = transaction.docs[i + 1] ?? transaction.doc
    const oldFrom = before.resolve(step.from)
    const from = after.resolve(step.from)
    if (
      !oldFrom.sameParent(before.resolve(step.to)) ||
      !from.sameParent(after.resolve(step.from + step.slice.size)) ||
      !from.parent.isTextblock ||
      !from.parent.sameMarkup(oldFrom.parent)
    )
      return null

    const pos = from.before()
    if (pos !== oldFrom.before() || (edited && pos !== edited.pos)) return null
    if (edited) edited.node = from.parent
    else edited = { node: from.parent, oldBlock: oldFrom.parent, pos }
  }
  return edited
}

// A final content diff can hide a replacement of unchanged code, or several
// edits in different blocks. Inspect each step in its own coordinate system.
function touchesCode(transaction: Transaction, name: string) {
  return transaction.mapping.maps.some((map, index) => {
    const step = transaction.steps[index]
    if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return false
    const before = transaction.docs[index]
    const after = transaction.docs[index + 1] ?? transaction.doc
    let hasRange = false
    let touched = false
    function visit(node: Node) {
      if (node.type.name === name) touched = true
      return !touched && !node.isTextblock
    }
    map.forEach((from, to, newFrom, newTo) => {
      hasRange = true
      if (!touched) before.nodesBetween(from, to, visit)
      if (!touched) after.nodesBetween(newFrom, newTo, visit)
    })
    // Attribute steps can change the language without changing any positions.
    return !hasRange || touched
  })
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
      apply: (transaction, decorationSet) => {
        if (!transaction.docChanged) return decorationSet
        const edited = singleBlockTextEdit(transaction)
        if (edited) {
          if (edited.node.type.name !== name)
            return decorationSet.map(transaction.mapping, transaction.doc)

          // Only Prism's inline ranges are replaced. Collapse the old content
          // first so even a token spanning the entire block disappears, then
          // shift later blocks by the new size. Leave the real mapping intact.
          const start = edited.pos + 1
          const onlyForPrism = new Mapping([
            new StepMap([start, edited.oldBlock.content.size, 0]),
            new StepMap([start, 0, edited.node.content.size]),
          ])
          return decorationSet
            .map(onlyForPrism, transaction.doc)
            .add(transaction.doc, blockDecorations(edited.node, edited.pos, instance))
        }

        return touchesCode(transaction, name)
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
