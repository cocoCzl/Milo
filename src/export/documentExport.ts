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
export class ExportCancelled extends Error {}
const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
export async function exportDocumentHTML(
  input: DocumentSnapshot,
  confirmLinkLoss?: ConfirmExportLinkLoss,
) {
  // Own the values across all awaits, including a user confirmation.
  const snapshot = { ...input }
  const inspected = inspectMarkdownDocument(snapshot.source)
  if (inspected.protectionReason)
    throw new Error('Export does not support documents containing raw HTML.')
  const host = document.createElement('div')
  const mount = document.createElement('div')
  // Use the same parser/schema extensions as the visual editor, without its
  // document session, history, NodeViews, publication timers or save callbacks.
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
    await editor.create()
    editor.action((ctx) => {
      const model = ctx.get(parserCtx)(inspected.body)
      if (!model) throw new Error('Could not convert this document.')
      host.replaceChildren(
        DOMSerializer.fromSchema(ctx.get(schemaCtx)).serializeFragment(model.content),
      )
    })
    // Parsing alone does not run Milkdown's heading-ID view plugin. Use its
    // duplicate suffix convention, while also avoiding literal suffix collisions.
    const ids = new Set<string>()
    for (const heading of host.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      const base = heading.id
      let id = base
      let count = 1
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
    if (lostLinks.length) {
      if (!confirmLinkLoss)
        throw new Error(`${lostLinks.length} relative links require confirmation before export.`)
      if (!(await confirmLinkLoss(lostLinks))) throw new ExportCancelled()
    }
    for (const code of host.querySelectorAll('pre > code')) {
      if (code.parentElement?.getAttribute('data-language')?.toLowerCase() === 'mermaid') {
        const svg = await renderMermaid(code.textContent ?? '', 'light')
        const frame = document.createElement('div')
        frame.innerHTML = svg
        // Mermaid strict + no config directives; remove navigation and event
        // attributes as defense in depth for standalone exported documents.
        for (const el of frame.querySelectorAll('*'))
          for (const attr of [...el.attributes])
            if (
              /^on/i.test(attr.name) ||
              ((attr.name === 'href' || attr.name === 'xlink:href') && !attr.value.startsWith('#'))
            )
              el.removeAttribute(attr.name)
        if (frame.querySelector('script,foreignObject'))
          throw new Error('This diagram requires unsupported HTML labels or scripts.')
        code.parentElement!.replaceWith(frame)
      }
    }
    for (const a of host.querySelectorAll('a'))
      if (!/^(https?:|mailto:|#)/i.test(a.getAttribute('href') ?? '')) a.removeAttribute('href')
    for (const image of host.querySelectorAll('img')) {
      const src = image.getAttribute('src') ?? ''
      if (/^data:image\/(png|jpeg|gif|webp|avif);base64,/i.test(src)) continue
      if (/^(https?:)?\/\//i.test(src))
        throw new Error(`Export does not support remote images: ${src}`)
      if (!src || /^[a-z][a-z\d+.-]*:/i.test(src))
        throw new Error(`Export requires a local or embedded image: ${src}`)
      if (!snapshot.path && !src.startsWith('/'))
        throw new Error('Save the document location before exporting relative images.')
      const parts = snapshot.path?.split('/').slice(0, -1) ?? []
      if (src.startsWith('/')) parts.length = 0
      for (const part of decodeURIComponent(src).split('/')) {
        if (part === '..') parts.pop()
        else if (part && part !== '.') parts.push(part)
      }
      if (!isTauri()) throw new Error('Local image export requires the desktop application.')
      const imagePath = '/' + parts.filter(Boolean).join('/')
      const extension = imagePath.split('.').at(-1)?.toLowerCase()
      const mime: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        gif: 'image/gif',
        webp: 'image/webp',
        avif: 'image/avif',
        svg: 'image/svg+xml',
      }
      if (!extension || !mime[extension]) throw new Error(`Unsupported image: ${src}`)
      const bytes = await invoke<ArrayBuffer | number[]>('read_document_export_image', {
        path: imagePath,
      })
      const blob = new Blob([new Uint8Array(bytes)], { type: mime[extension] })
      image.src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error(`Could not embed image: ${src}`))
        reader.readAsDataURL(blob)
      })
    }
    for (const image of host.querySelectorAll('img')) {
      const probe = new Image()
      if (typeof probe.decode === 'function') {
        probe.src = image.src
        try {
          await probe.decode()
        } catch {
          throw new Error(`Could not decode image: ${image.alt || 'image'}`)
        }
      }
    }
    const metadata = inspected.frontMatter
      ? `<details><summary>Front Matter</summary><pre>${escape(inspected.frontMatter)}</pre></details>`
      : ''
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"><title>${escape(snapshot.title)}</title><style>
@page{size:auto;margin:18mm}*{box-sizing:border-box}body{max-width:820px;margin:32px auto;padding:0 20px;color:#202020;background:white;font:16px/1.65 -apple-system,BlinkMacSystemFont,sans-serif;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;background:#f4f4f4;padding:12px;font:13px/1.5 ui-monospace,monospace}code{font-family:ui-monospace,monospace}table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:14px}th,td{border:1px solid #aaa;padding:6px;overflow-wrap:anywhere}thead{display:table-header-group}tr,img,svg{break-inside:avoid}img,svg{max-width:100%;height:auto}blockquote{border-left:3px solid #bbb;margin-left:0;padding-left:16px}a{color:#245898}@media print{body{max-width:none;margin:0;padding:0}pre{font-size:10pt}table{font-size:9pt}
/* WKWebView can ignore keep-with-next at block boundaries. Reserve just three
   body lines inside the unbreakable heading box, then let the following block
   flow into that space. Never wrap or prevent splitting an entire section. */
:is(h1,h2,h3,h4,h5,h6){page-break-inside:avoid;break-inside:avoid;page-break-after:avoid;break-after:avoid-page;padding-bottom:4.95rem;margin-bottom:-4.95rem}
:is(h1,h2,h3,h4,h5,h6)+*{page-break-before:avoid;break-before:avoid-page}
p,pre,table{page-break-inside:auto;break-inside:auto}p{orphans:3;widows:3}}
</style></head><body>${metadata}${host.innerHTML}</body></html>`
  } finally {
    await editor.destroy()
    host.remove()
    mount.remove()
  }
}
