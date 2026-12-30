import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { exportDocumentHTML } from './documentExport'
import { exportSnapshot } from './exportActions'
import { ExportBudget, MAX_EXPORT_BYTES } from './exportBudget'
import type { ExportProgress } from './exportTask'
import { renderMermaid } from '../editor/milkdown/mermaidPreview'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }))
vi.mock('../editor/milkdown/mermaidPreview', () => ({ renderMermaid: vi.fn() }))
const graph = '```mermaid\nflowchart LR; A-->B\n```\n\n'
const snapshot = (source = graph + '![one](image.png)\n\n![two](./image.png)') => ({
  source,
  path: '/tmp/doc.md',
  title: '标题😀',
  revision: 1,
})
const svg =
  '<svg viewBox="0 0 100 50"><style>.label{fill:#333}</style><text>图 &amp; 😀</text></svg>'
const decode = vi.fn(async () => undefined)
beforeEach(() => {
  vi.mocked(isTauri).mockReturnValue(true)
  vi.mocked(invoke).mockReset().mockResolvedValue([137, 80, 78, 71])
  vi.mocked(save).mockReset().mockResolvedValue('/tmp/export.html')
  vi.mocked(renderMermaid).mockReset().mockResolvedValue(svg)
  decode.mockClear()
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      decode = decode
      removeAttribute() {
        this.src = ''
      }
    },
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const outputCalls = () =>
  vi
    .mocked(invoke)
    .mock.calls.filter(([command]) =>
      ['write_document_export', 'print_document_export', 'export_document_pdf'].includes(command),
    )

it.each(['/tmp/note.txt', '/tmp/note', 'C:\\中文 空格 #%\\note.HTML '])(
  'does not write HTML to a path different from the native-authorized %s',
  async (selected) => {
    vi.mocked(save).mockResolvedValueOnce(selected)
    await expect(exportSnapshot(snapshot('# Only text'), 'html')).rejects.toThrow('extension')
    expect(outputCalls()).toEqual([])
  },
)
it('uses the exact HTML dialog destination including uppercase extension and literal characters', async () => {
  const selected = 'C:\\中文 空格 #%\\note.HTML'
  vi.mocked(save).mockResolvedValueOnce(selected)
  expect(await exportSnapshot(snapshot('# Only text'), 'html')).toBe('written')
  expect(outputCalls()[0][1]).toMatchObject({ path: selected })
})

it.each(['html', 'pdf', 'pdfFile'] as const)(
  'preflights every image before any Mermaid or output for %s',
  async (format) => {
    for (const [image, path, error] of [
      ['https://example.com/a.png', '/tmp/doc.md', 'remote images'],
      ['//example.com/a.png', '/tmp/doc.md', 'remote images'],
      ['image.bmp', '/tmp/doc.md', 'Unsupported image'],
      ['image.constructor', '/tmp/doc.md', 'Unsupported image'],
      ['image.png', null, 'Save the document location'],
      ['data:image/svg+xml;base64,AA==', '/tmp/doc.md', 'local or embedded'],
    ]) {
      await expect(
        exportSnapshot({ ...snapshot(graph + `![bad](${image})`), path }, format),
      ).rejects.toThrow(String(error))
    }
    expect(renderMermaid).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  },
)

it('reuses normalized image reads, encoding and decode only within one task, with occurrence progress', async () => {
  const encode = vi.spyOn(FileReader.prototype, 'readAsDataURL')
  const progress: ExportProgress[] = []
  const input = snapshot('![a](image.png)\n\n![b](assets/../image.png)\n\n![c](%69mage.png)')
  const html = await exportDocumentHTML(input, undefined, { onProgress: (p) => progress.push(p) })
  expect(invoke).toHaveBeenCalledExactlyOnceWith('read_document_export_image', {
    path: '/tmp/image.png',
  })
  expect(encode).toHaveBeenCalledTimes(1)
  expect(decode).toHaveBeenCalledTimes(1)
  expect(html.match(/data:image\/png;base64,iVBORw==/g)).toHaveLength(3)
  expect(progress.filter((p) => p.stage === 'images').map((p) => [p.completed, p.total])).toEqual([
    [0, 3],
    [1, 3],
    [2, 3],
    [3, 3],
  ])
  await exportDocumentHTML(input)
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(encode).toHaveBeenCalledTimes(2)
})

it('counts UTF-8, escaping, SVG, wrapper HTML and every base64 occurrence before encoding', async () => {
  const input = snapshot(graph + '# 中文😀 & 标题\n\n![一](image.png)\n\n![二](./image.png)')
  const html = await exportDocumentHTML(input)
  const bytes = new TextEncoder().encode(html).length
  expect(bytes).toBeGreaterThan(html.length)
  expect(await exportDocumentHTML(input, undefined, { maxBytes: bytes })).toBe(html)
  const encode = vi.spyOn(FileReader.prototype, 'readAsDataURL')
  await expect(exportDocumentHTML(input, undefined, { maxBytes: bytes - 1 })).rejects.toThrow(
    'output budget',
  )
  expect(encode).not.toHaveBeenCalled()
  const body = new DOMParser().parseFromString(html, 'text/html')
  expect(body.querySelector('h1')?.textContent).toBe('中文😀 & 标题')
  expect(body.querySelector('svg text')?.textContent).toBe('图 & 😀')
  expect(body.querySelector('svg style')?.textContent).toBe('.label{fill:#333}')
})
it('rejects base HTML and SVG overflow before subsequent expensive work, and caps lowered budgets', async () => {
  await expect(exportDocumentHTML(snapshot(), undefined, { maxBytes: 100 })).rejects.toThrow(
    'output budget',
  )
  expect(renderMermaid).not.toHaveBeenCalled()
  const base = await exportDocumentHTML(snapshot(''))
  vi.mocked(renderMermaid).mockResolvedValueOnce('<svg>' + '图'.repeat(1000) + '</svg>')
  await expect(
    exportDocumentHTML(snapshot(), undefined, {
      maxBytes: new TextEncoder().encode(base).length + 500,
    }),
  ).rejects.toThrow('output budget')
  expect(invoke).not.toHaveBeenCalled()
  const budget = new ExportBudget(MAX_EXPORT_BYTES + 1)
  budget.add(MAX_EXPORT_BYTES)
  expect(() => budget.add(1)).toThrow('output budget')
})

it.each(['html', 'pdf', 'pdfFile'] as const)(
  'cancels each preparation stage before output for %s',
  async (format) => {
    for (const stage of ['check', 'diagrams', 'images', 'output']) {
      vi.mocked(invoke).mockClear()
      vi.mocked(save).mockClear()
      const controller = new AbortController()
      const result = await exportSnapshot(snapshot(), format, undefined, {
        signal: controller.signal,
        onProgress: (p) => {
          if (p.stage === stage) controller.abort()
        },
      })
      expect(result).toBe('cancelled')
      expect(outputCalls()).toHaveLength(0)
      expect(save).not.toHaveBeenCalled()
    }
  },
)

it.each(['html', 'pdf', 'pdfFile'] as const)(
  'discards running Mermaid results and can retry %s after cancellation',
  async (format) => {
    let complete!: (svg: string) => void
    vi.mocked(renderMermaid).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    const controller = new AbortController()
    const pending = exportSnapshot(snapshot(), format, undefined, { signal: controller.signal })
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
    controller.abort()
    expect(await pending).toBe('cancelled')
    complete(svg)
    await Promise.resolve()
    expect(outputCalls()).toHaveLength(0)
    expect(await exportSnapshot(snapshot(), format)).toBe(format === 'pdf' ? 'print' : 'written')
    expect(outputCalls()).toHaveLength(1)
  },
)

it('discards a late image read without encoding or launching the next read', async () => {
  let complete!: (value: number[]) => void
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve as typeof complete
      }),
  )
  const encode = vi.spyOn(FileReader.prototype, 'readAsDataURL')
  const controller = new AbortController()
  const pending = exportSnapshot(snapshot('![a](a.png)\n\n![b](b.png)'), 'html', undefined, {
    signal: controller.signal,
  })
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
  controller.abort()
  expect(await pending).toBe('cancelled')
  complete([137, 80, 78, 71])
  await Promise.resolve()
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(encode).not.toHaveBeenCalled()
  expect(await exportSnapshot(snapshot('![a](a.png)'), 'html')).toBe('written')
})

it('keeps the captured path/title/body while the caller edits during an image read', async () => {
  let complete!: (value: number[]) => void
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve as typeof complete
      }),
  )
  const input = snapshot('Original snapshot\n\n![a](a.png)')
  const pending = exportSnapshot(input, 'html')
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
  Object.assign(input, {
    source: '# New live content',
    path: '/elsewhere/live.md',
    title: 'New title',
    revision: 2,
  })
  complete([137, 80, 78, 71])
  await pending
  expect(invoke).toHaveBeenCalledWith('read_document_export_image', { path: '/tmp/a.png' })
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: '标题😀.html' }))
  expect((outputCalls()[0][1] as { html: string }).html).toContain('Original snapshot')
  expect((outputCalls()[0][1] as { html: string }).html).not.toContain('New live content')
})

it('cancels while the native save picker waits and ignores its late chosen path', async () => {
  let complete!: (path: string) => void
  vi.mocked(save).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  const controller = new AbortController()
  const pending = exportSnapshot(snapshot('No images'), 'html', undefined, {
    signal: controller.signal,
  })
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
  controller.abort()
  expect(await pending).toBe('cancelled')
  complete('/tmp/must-not-write.html')
  await Promise.resolve()
  expect(outputCalls()).toHaveLength(0)
})

it.each(['html', 'pdf', 'pdfFile'] as const)(
  'does not report cancellation after committing %s output',
  async (format) => {
    let complete!: () => void
    vi.mocked(invoke).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = () => resolve(format === 'pdfFile' ? true : undefined)
        }),
    )
    const controller = new AbortController()
    const progress: ExportProgress[] = []
    const pending = exportSnapshot(snapshot('Only text'), format, undefined, {
      signal: controller.signal,
      onProgress: (p) => progress.push(p),
    })
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
    expect(progress.at(-1)).toEqual({ stage: 'output', cancellable: false, destination: format })
    controller.abort()
    complete()
    expect(await pending).toBe(format === 'pdf' ? 'print' : 'written')
    expect(outputCalls()).toHaveLength(1)
  },
)

it('aborts an in-flight FileReader and releases its event handlers before retry', async () => {
  const readers: FileReader[] = []
  vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
    readers.push(this)
  })
  const abort = vi.spyOn(FileReader.prototype, 'abort')
  const controller = new AbortController()
  const pending = exportSnapshot(snapshot('![a](a.png)'), 'html', undefined, {
    signal: controller.signal,
  })
  await vi.waitFor(() => expect(readers).toHaveLength(1))
  const [reader] = readers
  controller.abort()
  expect(await pending).toBe('cancelled')
  expect(abort).toHaveBeenCalledTimes(1)
  expect(reader.onload).toBeNull()
  expect(reader.onerror).toBeNull()
  expect(reader.onabort).toBeNull()
  expect(outputCalls()).toHaveLength(0)
})

it('clears the temporary image decode source and ignores late decode completion', async () => {
  let complete!: () => void
  const probes: Array<{ src: string }> = []
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      constructor() {
        probes.push(this)
      }
      decode() {
        return new Promise<void>((resolve) => {
          complete = resolve
        })
      }
      removeAttribute() {
        this.src = ''
      }
    },
  )
  const controller = new AbortController()
  const pending = exportSnapshot(snapshot('![a](a.png)'), 'pdf', undefined, {
    signal: controller.signal,
  })
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
  controller.abort()
  expect(await pending).toBe('cancelled')
  expect(probes[0].src).toBe('')
  complete()
  await Promise.resolve()
  expect(outputCalls()).toHaveLength(0)
})

it('preserves SVG foreign-content escaping rather than turning style text into markup', async () => {
  vi.mocked(renderMermaid).mockResolvedValueOnce(
    '<svg xmlns="http://www.w3.org/2000/svg"><style>&lt;/style&gt;&lt;script&gt;bad&lt;/script&gt;</style><text>safe</text></svg>',
  )
  const html = await exportDocumentHTML(snapshot(graph))
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  expect(parsed.querySelector('script')).toBeNull()
  expect(parsed.querySelector('svg style')?.textContent).toBe('</style><script>bad</script>')
})

it('hands only the offline snapshot and a suggestion to native PDF export, with cancellation, failure and retry', async () => {
  const input = { ...snapshot('# Only text'), title: '中文 #% Test.MARKDOWN' }
  vi.mocked(invoke)
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('file in use'))
    .mockResolvedValueOnce(true)
  const run = () => exportSnapshot(input, 'pdfFile', undefined, { locale: 'zh-CN' })
  expect(await run()).toBe('cancelled')
  await expect(run()).rejects.toThrow('file in use')
  expect(await run()).toBe('written')
  expect(save).not.toHaveBeenCalled()
  expect(outputCalls()).toHaveLength(3)
  for (const [name, args] of outputCalls()) {
    expect(name).toBe('export_document_pdf')
    expect(args).toEqual({
      filename: '中文 #% Test.pdf',
      chinese: true,
      html: expect.stringContaining("default-src 'none'; img-src data:"),
    })
  }
})
