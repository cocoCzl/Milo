import { Editor, defaultValueCtx, parserCtx, rootCtx, schemaCtx } from '@milkdown/core'
import { commonmark } from '@milkdown/preset-commonmark'
import { gfm, autoInsertSpanPlugin } from '@milkdown/preset-gfm'
import { DOMSerializer } from '@milkdown/prose/model'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { inspectMarkdownDocument } from '../editor/markdown/documentSafety'
import { miloTableAlignmentSchema } from '../editor/milkdown/tableAlignment'
import { miloEmptyTableCellSerializer } from '../editor/milkdown/tableEmptyCellSerializer'
import { miloSafariCompositionHardbreakSchema } from '../editor/milkdown/safariCompositionHardbreak'
import { renderMermaid } from '../editor/milkdown/mermaidPreview'
import { fileName, isAbsoluteFilePath, resolveLocalFileReference } from '../file-system/filePath'

export type DocumentSnapshot = {
  source: string
  path: string | null
  title: string
  revision: number
  lineEnding?: 'lf' | 'crlf'
  hasBom?: boolean
}
export type LostExportLink = { text: string; href: string }
export type ConfirmExportLinkLoss = (links: LostExportLink[]) => Promise<boolean>
export { ExportCancelled } from './exportTask'
import {
  awaitExport,
  checkExportCancelled,
  exportCheckpoint,
  ExportCancelled,
  type ExportOptions,
} from './exportTask'
import {
  collectExportHTML,
  escapedHTML,
  ExportBudget,
  serializeExportChildren,
} from './exportBudget'

const mime: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
}
function imageLocation(src: string, documentPath: string | null) {
  if (/^data:image\/(png|jpeg|gif|webp|avif);base64,/i.test(src)) return null
  if (/^(https?:)?\/\//i.test(src)) throw new Error(`Export does not support remote images: ${src}`)
  if (!src || (/^[a-z][a-z\d+.-]*:/i.test(src) && !/^file:/i.test(src) && !isAbsoluteFilePath(src)))
    throw new Error(`Export requires a local or embedded image: ${src}`)
  if (!documentPath && !isAbsoluteFilePath(src) && !/^file:/i.test(src))
    throw new Error('Save the document location before exporting relative images.')
  const resolved = resolveLocalFileReference(src, documentPath, {
    allowFileURL: true,
    allowWindowsPath: true,
  })
  if (!resolved) throw new Error(`Export requires a local or embedded image: ${src}`)
  const { path, hash } = resolved
  const extension = fileName(path).split('.').at(-1)?.toLowerCase()
  if (!extension || !Object.prototype.hasOwnProperty.call(mime, extension))
    throw new Error(`Unsupported image: ${src}`)
  if (!isTauri()) throw new Error('Local image export requires the desktop application.')
  return { path, hash, mime: mime[extension] }
}
async function encodeImage(bytes: Uint8Array, type: string, signal?: AbortSignal) {
  checkExportCancelled(signal)
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const cleanup = () => {
      signal?.removeEventListener('abort', abort)
      reader.onload = reader.onerror = reader.onabort = null
    }
    const abort = () => {
      cleanup()
      reader.abort()
      reject(new ExportCancelled())
    }
    reader.onload = () => {
      cleanup()
      resolve(String(reader.result))
    }
    reader.onerror = () => {
      cleanup()
      reject(new Error('Could not embed image.'))
    }
    reader.onabort = () => {
      cleanup()
      reject(new ExportCancelled())
    }
    signal?.addEventListener('abort', abort, { once: true })
    reader.readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }))
  })
}
async function decodeImage(src: string, alt: string, signal?: AbortSignal) {
  const probe = new Image()
  try {
    if (typeof probe.decode === 'function') {
      probe.src = src
      try {
        await awaitExport(probe.decode(), signal)
      } catch (error) {
        checkExportCancelled(signal)
        throw new Error(`Could not decode image: ${alt || 'image'}`, { cause: error })
      }
    }
  } finally {
    probe.removeAttribute('src')
  }
}
export async function exportDocumentHTML(
  input: DocumentSnapshot,
  confirmLinkLoss?: ConfirmExportLinkLoss,
  options: ExportOptions = {},
) {
  const snapshot = { ...input }
  const { signal } = options
  const progress = (stage: 'check' | 'diagrams' | 'images', completed?: number, total?: number) => {
    checkExportCancelled(signal)
    options.onProgress?.({ stage, completed, total, cancellable: true })
  }
  progress('check')
  await exportCheckpoint(signal)
  const inspected = inspectMarkdownDocument(snapshot.source)
  if (inspected.protectionReason)
    throw new Error('Export does not support documents containing raw HTML.')
  const host = document.createElement('div')
  const mount = document.createElement('div')
  const imageCache = new Map<string, Promise<string>>()
  const locations = new Map<string, ReturnType<typeof imageLocation>>()
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, mount)
      ctx.set(defaultValueCtx, '')
    })
    .use(commonmark)
    .use(miloSafariCompositionHardbreakSchema)
    .use(gfm.filter((plugin) => plugin !== autoInsertSpanPlugin))
    .use(miloTableAlignmentSchema)
    .use(miloEmptyTableCellSerializer)
  try {
    // Creation must settle before destroy; abort is checked immediately after it.
    await editor.create()
    checkExportCancelled(signal)
    editor.action((ctx) => {
      const model = ctx.get(parserCtx)(inspected.body)
      if (!model) throw new Error('Could not convert this document.')
      // Validate model attributes before creating any <img>. Even a detached
      // image element can start a network request as soon as src is assigned.
      model.descendants((node) => {
        if (node.type.name !== 'image') return
        const src = String(node.attrs.src ?? '')
        if (!locations.has(src)) locations.set(src, imageLocation(src, snapshot.path))
      })
      const serializer = DOMSerializer.fromSchema(ctx.get(schemaCtx))
      const inertImages = new DOMSerializer(
        {
          ...serializer.nodes,
          image: (node) => [
            'img',
            {
              alt: node.attrs.alt,
              title: node.attrs.title,
              'data-milo-export-src': node.attrs.src,
            },
          ],
        },
        serializer.marks,
      )
      host.replaceChildren(inertImages.serializeFragment(model.content))
    })
    // The editor's task node view/CSS is not part of standalone export.
    // Emit a real, read-only form marker so screen and system printing retain
    // both states even outside Milo; only the exported detached DOM changes.
    for (const item of host.querySelectorAll<HTMLElement>('li[data-checked]')) {
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.disabled = true
      checkbox.setAttribute(
        'aria-label',
        item.dataset.checked === 'true' ? 'Completed task' : 'Incomplete task',
      )
      if (item.dataset.checked === 'true') checkbox.setAttribute('checked', '')
      item.prepend(checkbox)
    }
    const ids = new Set<string>()
    for (const heading of host.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      const base = heading.id
      let id = base,
        count = 1
      while (ids.has(id)) id = `${base}-#${++count}`
      heading.id = id
      ids.add(id)
    }
    const lostLinks: LostExportLink[] = []
    for (const a of host.querySelectorAll('a')) {
      const href = a.getAttribute('href') ?? ''
      if (/^(https?:|mailto:|#)/i.test(href)) continue
      if (href && !/^[a-z][a-z\d+.-]*:/i.test(href))
        lostLinks.push({ text: a.textContent ?? '', href })
      a.removeAttribute('href')
    }
    // Enumerate every authored image before starting any graph or image work.
    const images = [...host.querySelectorAll('img')].map((image) => ({
      image,
      src: image.getAttribute('data-milo-export-src') ?? '',
      location: locations.get(image.getAttribute('data-milo-export-src') ?? '')!,
    }))
    const uses = new Map<string, number>()
    for (const { image, location } of images) {
      image.removeAttribute('data-milo-export-src')
      image.setAttribute('src', '')
      if (location) {
        uses.set(location.path, (uses.get(location.path) ?? 0) + 1)
      }
    }
    const diagrams = [...host.querySelectorAll('pre > code')]
      .filter(
        (code) => code.parentElement?.getAttribute('data-language')?.toLowerCase() === 'mermaid',
      )
      .map((code) => {
        const frame = document.createElement('div')
        const source = code.textContent ?? ''
        code.parentElement!.replaceWith(frame)
        return { frame, source }
      })
    const budget = new ExportBudget(options.maxBytes)
    await budget.measure(documentParts(host, snapshot.title, inspected.frontMatter), signal)
    for (const { src, location } of images)
      if (!location) await budget.measure(escapedHTML(src, true), signal)
    if (lostLinks.length) {
      if (!confirmLinkLoss)
        throw new Error(`${lostLinks.length} relative links require confirmation before export.`)
      if (!(await awaitExport(confirmLinkLoss(lostLinks), signal))) throw new ExportCancelled()
    }
    progress('diagrams', 0, diagrams.length)
    await exportCheckpoint(signal)
    for (const [index, { frame, source }] of diagrams.entries()) {
      checkExportCancelled(signal)
      const svg = await awaitExport(renderMermaid(source, 'light', { signal }), signal)
      checkExportCancelled(signal)
      // Reject an oversized library result before parsing another large DOM.
      const svgBudget = new ExportBudget(budget.limit - budget.bytes)
      await svgBudget.measure([svg], signal)
      frame.innerHTML = svg
      for (const el of frame.querySelectorAll('*'))
        for (const attr of [...el.attributes])
          if (
            /^on/i.test(attr.name) ||
            ((attr.name === 'href' || attr.name === 'xlink:href') && !attr.value.startsWith('#'))
          )
            el.removeAttribute(attr.name)
      if (frame.querySelector('script,foreignObject'))
        throw new Error('This diagram requires unsupported HTML labels or scripts.')
      await budget.measure(serializeExportChildren(frame), signal)
      progress('diagrams', index + 1, diagrams.length)
      await exportCheckpoint(signal)
    }
    progress('images', 0, images.length)
    await exportCheckpoint(signal)
    for (const [index, { image, src, location }] of images.entries()) {
      checkExportCancelled(signal)
      if (location) {
        let cached = imageCache.get(location.path)
        if (!cached) {
          cached = (async () => {
            const response = await awaitExport(
              invoke<ArrayBuffer | number[]>('read_document_export_image', { path: location.path }),
              signal,
            )
            checkExportCancelled(signal)
            const bytes = new Uint8Array(response)
            const urlBytes =
              `data:${location.mime};base64,`.length + 4 * Math.ceil(bytes.byteLength / 3)
            // Reserve EVERY final occurrence before base64 allocation/encoding.
            budget.add(urlBytes * uses.get(location.path)!)
            const url = await encodeImage(bytes, location.mime, signal)
            await decodeImage(url, image.alt, signal)
            return url
          })()
          imageCache.set(location.path, cached)
        }
        image.src = (await awaitExport(cached, signal)) + location.hash
      } else {
        await decodeImage(src, image.alt, signal)
        image.src = src
      }
      progress('images', index + 1, images.length)
      await exportCheckpoint(signal)
    }
    options.onProgress?.({ stage: 'output', cancellable: true })
    await exportCheckpoint(signal)
    return await collectExportHTML(
      documentParts(host, snapshot.title, inspected.frontMatter),
      budget.limit,
      signal,
    )
  } finally {
    imageCache.clear()
    host.replaceChildren()
    mount.remove()
    await editor.destroy()
  }
}

function* documentParts(host: HTMLElement, title: string, frontMatter: string): Generator<string> {
  yield '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; font-src \'none\'; base-uri \'none\'; form-action \'none\'"><title>'
  yield* escapedHTML(title)
  yield "</title><style>\n@page{size:auto;margin:18mm}*{box-sizing:border-box}body{max-width:820px;margin:32px auto;padding:0 20px;color:#202020;background:white;font:16px/1.65 -apple-system,BlinkMacSystemFont,sans-serif;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;background:#f4f4f4;padding:12px;font:13px/1.5 ui-monospace,monospace}code{font-family:ui-monospace,monospace}table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:14px}th,td{border:1px solid #aaa;padding:6px;overflow-wrap:anywhere}thead{display:table-header-group}tr,img,svg{break-inside:avoid}img,svg{max-width:100%;height:auto}blockquote{border-left:3px solid #bbb;margin-left:0;padding-left:16px}a{color:#245898}li[data-checked]{position:relative;list-style:none;padding-left:1.6em}li[data-checked]>input[type=checkbox]{position:absolute;left:0;top:.3em;width:1em;height:1em;margin:0;accent-color:#263445}li[data-checked=true]>p{text-decoration:line-through}@media print{body{max-width:none;margin:0;padding:0}pre{font-size:10pt}table{font-size:9pt;width:calc(100% - 2px)}\n/* Leave collapsed outer borders inside WKWebView's rounded print clip. */\n/* WKWebView can ignore keep-with-next at block boundaries. Reserve just three\n   body lines inside the unbreakable heading box, then let the following block\n   flow into that space. Never wrap or prevent splitting an entire section. */\n:is(h1,h2,h3,h4,h5,h6){page-break-inside:avoid;break-inside:avoid;page-break-after:avoid;break-after:avoid-page;padding-bottom:4.95rem;margin-bottom:-4.95rem}\n:is(h1,h2,h3,h4,h5,h6)+*{page-break-before:avoid;break-before:avoid-page}\np,pre,table{page-break-inside:auto;break-inside:auto}p{orphans:3;widows:3}}\n</style></head><body>"
  if (frontMatter) {
    yield '<details><summary>Front Matter</summary><pre>'
    yield* escapedHTML(frontMatter)
    yield '</pre></details>'
  }
  yield* serializeExportChildren(host)
  yield '</body></html>'
}
