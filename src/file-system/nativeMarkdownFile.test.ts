import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }))

import {
  pickMarkdownSavePath,
  ensureMarkdownExtension,
  browseMarkdownFolder,
  recoverAndReadMarkdownFile,
  writeImageAsset,
  writeMarkdownFile,
  writeMarkdownFileSafely,
} from './nativeMarkdownFile'
import { save } from '@tauri-apps/plugin-dialog'

it.each(['C:\\中文 空格 #%\\note.txt', '/tmp/note', '/tmp/note.md '])(
  'does not change the native-confirmed Markdown destination %s',
  async (selected) => {
    vi.mocked(save).mockResolvedValueOnce(selected)
    await expect(pickMarkdownSavePath('Untitled.md')).rejects.toThrow('extension')
  },
)
it.each(['C:\\中文 空格 #%\\note.MD', '/tmp/note.markdown', '/tmp/note.md.md'])(
  'preserves the exact native-confirmed path %s',
  async (selected) => {
    vi.mocked(save).mockResolvedValueOnce(selected)
    expect(await pickMarkdownSavePath('Untitled.md')).toBe(selected)
  },
)

afterEach(() => vi.restoreAllMocks())

describe('ensureMarkdownExtension', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('preserves Markdown extensions and adds .md when a save path has none', () => {
    expect(ensureMarkdownExtension('/notes/ideas.md')).toBe('/notes/ideas.md')
    expect(ensureMarkdownExtension('/notes/ideas.MARKDOWN')).toBe('/notes/ideas.MARKDOWN')
    expect(ensureMarkdownExtension('/notes/ideas')).toBe('/notes/ideas.md')
  })

  it('wraps native write requests in the Rust command argument name', async () => {
    const document = {
      path: '/notes/ideas.md',
      markdown: '# Ideas',
      lineEnding: 'lf' as const,
      hasBom: false,
    }
    const image = { bytes: [137, 80], mimeType: 'image/png' }

    await writeMarkdownFile(document)
    await writeImageAsset(document.path, image)

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, 'write_markdown_document', {
      request: document,
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(
      2,
      'write_image_asset_binary',
      new Uint8Array(image.bytes),
      {
        headers: {
          'x-milo-document': JSON.stringify(document.path),
          'x-milo-mime': image.mimeType,
        },
      },
    )
  })

  it('sends an exact Windows disk baseline without normalizing mixed newlines or BOM metadata', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
    const expected = {
      path: 'C:\\中文 #%25.md',
      markdown: 'before\r\nmixed\nlast\r',
      lineEnding: 'crlf' as const,
      hasBom: true,
    }
    const next = { ...expected, markdown: 'after\n' }
    await writeMarkdownFile(next, expected)
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('write_markdown_document', {
      request: { ...next, expectedDisk: { markdown: expected.markdown, hasBom: true } },
    })
  })

  it.each(['MacIntel', 'Linux x86_64'])(
    'does not change the ordinary IPC payload on %s',
    async (platform) => {
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
      const document = {
        path: '/notes/a.md',
        markdown: 'after\n',
        lineEnding: 'lf' as const,
        hasBom: false,
      }
      await writeMarkdownFile(document, { ...document, markdown: 'before\n' })
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('write_markdown_document', {
        request: document,
      })
    },
  )

  it('recovers an ordinary macOS document before reading and sends its expected disk version to safe save', async () => {
    const expected = {
      path: '/notes/ordinary.md',
      markdown: '# Before',
      lineEnding: 'lf' as const,
      hasBom: false,
    }
    const next = { ...expected, markdown: '# After' }
    mocks.invoke
      .mockResolvedValueOnce('Clean')
      .mockResolvedValueOnce(expected)
      .mockResolvedValueOnce(next)

    await recoverAndReadMarkdownFile(expected.path, true)
    await writeMarkdownFileSafely(next, expected)

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, 'recover_markdown_document_safe_v2', {
      path: expected.path,
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, 'read_markdown_document', {
      path: expected.path,
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(3, 'write_markdown_document_safe_v2', {
      request: {
        ...next,
        expectedMarkdown: expected.markdown,
        expectedLineEnding: expected.lineEnding,
        expectedHasBom: expected.hasBom,
      },
    })
  })

  it('requests create-new semantics for a new macOS document instead of falling back to atomic replace', async () => {
    const document = {
      path: '/notes/new.md',
      markdown: '# New',
      lineEnding: 'lf' as const,
      hasBom: false,
    }
    mocks.invoke.mockResolvedValueOnce(document)

    await writeMarkdownFileSafely(document, null)

    expect(mocks.invoke).toHaveBeenCalledWith('write_markdown_document_safe_v2', {
      request: {
        ...document,
        expectedMarkdown: null,
        expectedLineEnding: null,
        expectedHasBom: null,
      },
    })
  })

  it('surfaces an unfinished recovery state as an explicit data-protection error', async () => {
    mocks.invoke.mockRejectedValueOnce('SAFE_SAVE_RECOVERY_BLOCKED[corrupt-marker]: invalid JSON')

    await expect(recoverAndReadMarkdownFile('/notes/corrupt.md', true)).rejects.toThrow(
      'Milo detected an unfinished file recovery state',
    )
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
})

it('binds a continuation offset to its opaque native directory snapshot', async () => {
  await browseMarkdownFolder('/notes', true, 200, 'snapshot-abc')
  expect(mocks.invoke).toHaveBeenLastCalledWith('browse_markdown_folder', {
    path: '/notes',
    excludedNames: [],
    offset: 200,
    snapshotId: 'snapshot-abc',
  })
})
