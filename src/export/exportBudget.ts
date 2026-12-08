import { exportCheckpoint } from './exportTask'

export const MAX_EXPORT_BYTES = 48 * 1024 * 1024
const encoder = new TextEncoder()
const voidTags = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

// Emit bounded pieces, including large text/attribute values. The same
// serializer measures and produces output, so escaping and UTF-8 count agree.
export function* escapedHTML(value: string, attribute = false): Generator<string> {
  for (let start = 0; start < value.length; ) {
    let end = Math.min(value.length, start + 16384)
    const last = value.charCodeAt(end - 1)
    if (end < value.length && last >= 0xd800 && last <= 0xdbff) end--
    yield value
      .slice(start, end)
      .replace(
        attribute ? /[&"<>]/g : /[&<>]/g,
        (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!,
      )
    start = end
  }
}
export function* serializeExportNode(node: Node): Generator<string> {
  if (node.nodeType === Node.TEXT_NODE) {
    // Only HTML style is raw text. SVG style uses foreign-content parsing:
    // escape its text so encoded closing tags cannot become markup on reparse.
    if (
      node.parentElement?.localName === 'style' &&
      node.parentElement.namespaceURI === 'http://www.w3.org/1999/xhtml'
    )
      yield node.textContent ?? ''
    else yield* escapedHTML(node.textContent ?? '')
  } else if (node instanceof Element) {
    const tag = node.localName
    yield `<${tag}`
    for (const attr of node.attributes) {
      yield ` ${attr.name}="`
      yield* escapedHTML(attr.value, true)
      yield '"'
    }
    yield '>'
    for (const child of node.childNodes) yield* serializeExportNode(child)
    if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !voidTags.has(tag))
      yield `</${tag}>`
  } else if (node.nodeType === Node.COMMENT_NODE) yield `<!--${node.textContent}-->`
}
export function* serializeExportChildren(node: Node): Generator<string> {
  for (const child of node.childNodes) yield* serializeExportNode(child)
}
export class ExportBudget {
  bytes = 0
  readonly limit: number
  constructor(limit = MAX_EXPORT_BYTES) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('Invalid export budget.')
    this.limit = Math.min(limit, MAX_EXPORT_BYTES)
  }
  add(bytes: number) {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || this.bytes + bytes > this.limit)
      throw new Error('Export exceeds the 48 MiB output budget.')
    this.bytes += bytes
  }
  async measure(parts: Iterable<string>, signal?: AbortSignal) {
    let count = 0
    for (const part of parts) {
      // Library SVGs can arrive as one large string. Bound the encoder's
      // temporary byte arrays too, without breaking UTF-16 surrogate pairs.
      for (let start = 0; start < part.length; ) {
        let end = Math.min(start + 16384, part.length)
        const last = part.charCodeAt(end - 1)
        if (end < part.length && last >= 0xd800 && last <= 0xdbff) end--
        this.add(encoder.encode(part.slice(start, end)).byteLength)
        start = end
      }
      if (++count % 128 === 0) await exportCheckpoint(signal)
    }
  }
}
export async function collectExportHTML(
  parts: Iterable<string>,
  limit: number,
  signal?: AbortSignal,
) {
  const budget = new ExportBudget(limit)
  const chunks: string[] = []
  let count = 0
  for (const part of parts) {
    budget.add(encoder.encode(part).byteLength)
    chunks.push(part)
    if (++count % 128 === 0) await exportCheckpoint(signal)
  }
  await exportCheckpoint(signal)
  return chunks.join('')
}
