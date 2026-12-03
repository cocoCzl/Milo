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
it.each(['html', 'pdf'] as const)(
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
