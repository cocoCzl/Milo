import { expect, it, vi } from 'vitest'
import { exportDocumentHTML } from './documentExport'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { exportSnapshot } from './exportActions'
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }))
vi.mock('../editor/milkdown/mermaidPreview', () => ({
  renderMermaid: vi.fn().mockResolvedValue('<svg viewBox="0 0 10 10"><text>graph</text></svg>'),
}))
it('exports complete supported structure using the editor schema without altering the source', async () => {
  const source =
    '---\ntitle: metadata\n---\n\n# Title\n\n- **bold**\n  - nested\n\n| A | B |\n|---|---|\n| x | y |\n\n```ts\nconst a = 1\n```\n\n![image](data:image/png;base64,aGVsbG8=)\n'
  const html = await exportDocumentHTML({ source, path: null, title: '<unsafe>', revision: 1 })
  const doc = new DOMParser().parseFromString(html, 'text/html')
  expect(doc.title).toBe('<unsafe>')
  expect(doc.querySelector('h1')?.textContent).toBe('Title')
  expect(doc.querySelector('li strong')?.textContent).toBe('bold')
  expect(doc.querySelectorAll('li')).toHaveLength(2)
  expect(doc.querySelector('td')?.textContent).toBe('x')
  expect(doc.querySelector('pre code')?.textContent).toBe('const a = 1')
  expect(doc.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,aGVsbG8=')
  expect(doc.querySelector('details')?.textContent).toContain('title: metadata')
  expect(doc.querySelectorAll('script')).toHaveLength(0)
  expect(source).toContain('# Title')
})
it.each(['html', 'pdf', 'pdfFile'] as const)(
  'stops %s export before output for unsupported content',
  async (format) => {
    vi.clearAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    for (const [source, message] of [
      ['<div>raw content</div>', 'raw HTML'],
      ['![remote](https://example.com/image.png)', 'remote images'],
      ['![remote](//example.com/image.png)', 'remote images'],
    ]) {
      await expect(
        exportSnapshot({ source, path: null, title: 'Unsupported', revision: 0 }, format),
      ).rejects.toThrow(message)
    }
    expect(save).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
    vi.mocked(isTauri).mockReturnValue(false)
  },
)
it.each([new Uint8Array([137, 80, 78, 71]).buffer, [137, 80, 78, 71]])(
  'embeds binary image responses from both native IPC transports',
  async (bytes) => {
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(invoke).mockResolvedValue(bytes)
    const html = await exportDocumentHTML({
      source: '![local](image.png)',
      path: '/tmp/note.md',
      title: 'Image',
      revision: 0,
    })
    expect(html).toContain('data:image/png;base64,iVBORw==')
    expect(invoke).toHaveBeenCalledWith('read_document_export_image', { path: '/tmp/image.png' })
    const unsaved = await exportDocumentHTML({
      source: '![absolute](/tmp/image.png)',
      path: null,
      title: 'Unsaved',
      revision: 1,
    })
    expect(unsaved).toContain('data:image/png;base64,iVBORw==')
    vi.mocked(isTauri).mockReturnValue(false)
  },
)
it('renders Mermaid and rejects raw HTML or missing local images instead of incomplete exports', async () => {
  const html = await exportDocumentHTML({
    source: '```mermaid\nflowchart TD\nA-->B\n```',
    path: null,
    title: 'Diagram',
    revision: 0,
  })
  expect(html).toContain('<svg')
  await expect(
    exportDocumentHTML({
      source: '<script>alert(1)</script>',
      path: null,
      title: 'Unsafe',
      revision: 0,
    }),
  ).rejects.toThrow('raw HTML')
  await expect(
    exportDocumentHTML({
      source: '![image](assets/missing.png)',
      path: null,
      title: 'Image',
      revision: 0,
    }),
  ).rejects.toThrow('Save the document location')
})

it.each(['html', 'pdf', 'pdfFile'] as const)(
  'requires explicit link-loss confirmation for %s and keeps its snapshot',
  async (format) => {
    vi.clearAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(save).mockResolvedValue('/tmp/export.html')
    const snapshot = {
      source:
        '[安装](./installation.md)\n\n[架构](../docs/architecture.md#模块划分)\n\n[bad](javascript:alert)\n\n[web](https://example.com)',
      path: '/tmp/doc.md',
      title: 'Before',
      revision: 1,
    }
    await expect(exportDocumentHTML(snapshot)).rejects.toThrow('2 relative links')
    const cancel = vi.fn(async (links: import('./documentExport').LostExportLink[]) => {
      expect(links).toHaveLength(2)
      return false
    })
    await exportSnapshot(snapshot, format, cancel)
    expect(cancel.mock.calls[0][0]).toEqual([
      { text: '安装', href: './installation.md' },
      { text: '架构', href: '../docs/architecture.md#模块划分' },
    ])
    expect(invoke).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    let confirm!: (value: boolean) => void
    const pending = exportSnapshot(
      snapshot,
      format,
      () =>
        new Promise((resolve) => {
          confirm = resolve
        }),
    )
    await vi.waitFor(() => expect(confirm).toBeTypeOf('function'))
    snapshot.source = '# Changed while waiting'
    snapshot.title = 'After'
    confirm(true)
    await pending
    const output = vi
      .mocked(invoke)
      .mock.calls.find(
        ([name]) =>
          name ===
          {
            html: 'write_document_export',
            pdf: 'print_document_export',
            pdfFile: 'export_document_pdf',
          }[format],
      )!
    const html = (output[1] as { html: string }).html
    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.title).toBe('Before')
    expect([...doc.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      null,
      null,
      null,
      'https://example.com',
    ])
    expect(html).not.toContain('Changed while waiting')
    vi.mocked(isTauri).mockReturnValue(false)
  },
)

it('assigns distinct heading targets and preserves encoded fragment links', async () => {
  const html = await exportDocumentHTML({
    source:
      '# Normal title\n\n# 模块划分\n\n# 模块划分\n\n[normal](#normal-title) [中文](#%E6%A8%A1%E5%9D%97%E5%88%92%E5%88%86) [duplicate](#%E6%A8%A1%E5%9D%97%E5%88%92%E5%88%86-%232)',
    path: null,
    title: 'Anchors',
    revision: 0,
  })
  const doc = new DOMParser().parseFromString(html, 'text/html')
  expect([...doc.querySelectorAll('h1')].map((h) => h.id)).toEqual([
    'normal-title',
    '模块划分',
    '模块划分-#2',
  ])
  for (const link of doc.querySelectorAll('a'))
    expect(
      doc.getElementById(decodeURIComponent(link.getAttribute('href')!.slice(1))),
    ).not.toBeNull()
})

it.each([
  [
    String.raw`C:\中文 #100%\note.md`,
    './assets/图%20%23%2520.png',
    String.raw`C:\中文 #100%\assets\图 #%20.png`,
  ],
  [
    String.raw`\\server\share\Notes\note.md`,
    '../assets/图%20片.png',
    String.raw`\\server\share\assets\图 片.png`,
  ],
  [String.raw`\\?\C:\Notes\note.md`, '../assets/a.png', String.raw`\\?\C:\assets\a.png`],
  [
    String.raw`\\?\UNC\server\share\Notes\note.md`,
    '../assets/a.png',
    String.raw`\\?\UNC\server\share\assets\a.png`,
  ],
  ['/notes/中文 #100%/note.md', './a%23b%2520.png', '/notes/中文 #100%/a#b%20.png'],
  [null, 'file:///C:/Images/a%23100%25.png', String.raw`C:\Images\a#100%.png`],
])(
  'exports a local image from %s using a native path, without confusing URL delimiters',
  async (path, src, expected) => {
    vi.clearAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(invoke).mockResolvedValue([137, 80, 78, 71])
    try {
      const html = await exportDocumentHTML({
        source: `![local](<${src}>)`,
        path,
        title: 'Paths',
        revision: 0,
      })
      expect(invoke).toHaveBeenCalledExactlyOnceWith('read_document_export_image', {
        path: expected,
      })
      expect(html).toContain('data:image/png;base64,iVBORw==')
    } finally {
      vi.mocked(isTauri).mockReturnValue(false)
    }
  },
)

it('exports real read-only task markers for completed, pending and nested items', async () => {
  const source = '- [ ] Pending\n- [x] Done\n  - [ ] Nested pending\n  - [x] Nested done\n'
  const html = await exportDocumentHTML({ source, path: null, title: 'Tasks', revision: 0 })
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const tasks = [...doc.querySelectorAll('li[data-checked]')]
  expect(tasks).toHaveLength(4)
  expect(tasks.map((task) => task.getAttribute('data-checked'))).toEqual([
    'false',
    'true',
    'false',
    'true',
  ])
  for (const task of tasks) {
    const input = task.querySelector(':scope > input') as HTMLInputElement
    expect(input.type).toBe('checkbox')
    expect(input.disabled).toBe(true)
    expect(input.checked).toBe(task.getAttribute('data-checked') === 'true')
  }
  expect(html).toContain('text-decoration:line-through')
})
