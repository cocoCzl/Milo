import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  pickMarkdownFile: vi.fn(),
  pickMarkdownSavePath: vi.fn(),
  inspectMarkdownSaveTarget: vi.fn(),
  confirmMarkdownReplacement: vi.fn(),
  recoverAndReadMarkdownFile: vi.fn(),
  readMarkdownFile: vi.fn(),
  usesMacOSSafeSaveV2: vi.fn(),
  usesWindowsSaveGuard: vi.fn(),
  watchMarkdownFile: vi.fn(),
  writeImageAsset: vi.fn(),
  writeMarkdownFile: vi.fn(),
  writeMarkdownFileSafely: vi.fn(),
}))

vi.mock('../file-system/nativeMarkdownFile', () => ({
  pickMarkdownFile: mocks.pickMarkdownFile,
  pickMarkdownSavePath: mocks.pickMarkdownSavePath,
  inspectMarkdownSaveTarget: mocks.inspectMarkdownSaveTarget,
  confirmMarkdownReplacement: mocks.confirmMarkdownReplacement,
  recoverAndReadMarkdownFile: mocks.recoverAndReadMarkdownFile,
  readMarkdownFile: mocks.readMarkdownFile,
  usesMacOSSafeSaveV2: mocks.usesMacOSSafeSaveV2,
  usesWindowsSaveGuard: mocks.usesWindowsSaveGuard,
  writeImageAsset: mocks.writeImageAsset,
  writeMarkdownFile: mocks.writeMarkdownFile,
  writeMarkdownFileSafely: mocks.writeMarkdownFileSafely,
}))

vi.mock('../file-system/nativeFileWatcher', () => ({
  watchMarkdownFile: mocks.watchMarkdownFile,
}))

import { useDocumentSession } from './useDocumentSession'
import type { EditorFlush } from '../editor/editorFlush'

const draftMocks = vi.hoisted(() => ({
  queueDraft: vi.fn(),
  flushDrafts: vi.fn(),
  readDrafts: vi.fn(),
}))
vi.mock('../file-system/draftRecovery', () => draftMocks)

const path = '/tmp/milo-note.md'

describe('useDocumentSession', () => {
  let fileOnDisk = '# Before\n'
  let notifyChange: (() => void) | undefined

  beforeEach(() => {
    vi.clearAllMocks()
    draftMocks.queueDraft.mockResolvedValue(undefined)
    draftMocks.flushDrafts.mockResolvedValue([])
    draftMocks.readDrafts.mockResolvedValue({ drafts: [], errors: [] })
    fileOnDisk = '# Before\n'
    notifyChange = undefined
    mocks.pickMarkdownFile.mockResolvedValue(path)
    mocks.inspectMarkdownSaveTarget.mockImplementation(async (path) => ({
      path,
      expectedDisk: null,
    }))
    mocks.confirmMarkdownReplacement.mockResolvedValue(true)
    mocks.readMarkdownFile.mockImplementation(async () => ({
      path,
      markdown: fileOnDisk,
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    mocks.recoverAndReadMarkdownFile.mockImplementation(async (requestedPath) =>
      mocks.readMarkdownFile(requestedPath),
    )
    mocks.usesMacOSSafeSaveV2.mockReturnValue(false)
    mocks.usesWindowsSaveGuard.mockReturnValue(false)
    mocks.writeMarkdownFile.mockImplementation(async (document) => {
      fileOnDisk = document.markdown
      return { ...document }
    })
    mocks.writeMarkdownFileSafely.mockImplementation(async (document) => {
      fileOnDisk = document.markdown
      return { ...document }
    })
    mocks.writeImageAsset.mockResolvedValue({
      path: '/tmp/assets/image.png',
      relativePath: 'assets/image.png',
    })
    mocks.watchMarkdownFile.mockImplementation(async (_path, onChange) => {
      notifyChange = onChange
      return async () => undefined
    })
  })

  afterEach(() => {
    // Vitest globals are disabled, so Testing Library cannot register its
    // automatic cleanup. Unmount before restoring timers to isolate sessions.
    cleanup()
    vi.useRealTimers()
  })

  async function openSavedDocument() {
    const session = renderHook(() => useDocumentSession())

    await act(async () => {
      await session.result.current.openDocument()
    })

    await waitFor(() => expect(notifyChange).toBeTypeOf('function'))
    return session
  }

  it('captures the latest stable editor snapshot for read-only consumers without writing or marking saved', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    const origin = originFor(session, id)
    act(() => {
      session.result.current.markContentChanged(origin)
      session.result.current.registerFlush(id, () => {
        session.result.current.updateMarkdown(origin, '# Latest unsaved\n')
        return true
      })
    })
    let snapshot!: ReturnType<typeof session.result.current.captureDocument>
    act(() => {
      snapshot = session.result.current.captureDocument(id)
    })
    expect(snapshot.source).toBe('# Latest unsaved\n')
    expect(snapshot.path).toBe(path)
    expect(session.result.current.document.isDirty).toBe(true)
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()
    act(() => session.result.current.updateComposition(origin, { phase: 'composing' }))
    expect(() => session.result.current.captureDocument(id)).toThrow('Confirm or cancel')
    expect(() => session.result.current.captureDocument(-1)).toThrow('not ready')
  })

  it('defers a revision-bound autosave without publishing newer input, then saves the published revision and flushes manual saves immediately', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    const origin = originFor(session, id)
    let pending: string | null = 'New model\n'
    const flush = vi.fn<EditorFlush>((options) => {
      if (pending !== null && options?.deferPending) return false
      if (pending !== null) {
        session.result.current.updateMarkdown(origin, pending)
        pending = null
      }
      return true
    })
    act(() => session.result.current.registerFlush(id, flush))
    vi.useFakeTimers()
    act(() => session.result.current.markContentChanged(origin))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(flush).toHaveBeenCalledWith({ deferPending: true })
    expect(session.result.current.document.markdown).toBe('# Before\n')
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(flush).toHaveBeenCalledTimes(1) // No retry loop before publication.
    act(() => {
      session.result.current.updateMarkdown(origin, pending!)
      pending = null
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(fileOnDisk).toBe('New model\n')
    expect(session.result.current.document.isDirty).toBe(false)
    act(() => {
      pending = 'Latest manual model\n'
      session.result.current.markContentChanged(origin)
    })
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(true)
    })
    expect(fileOnDisk).toBe('Latest manual model\n')
    expect(session.result.current.document.isDirty).toBe(false)
  })

  it.each([false, true])(
    'saves CRLF with BOM twice, ignores watcher echoes and detects real changes (safe=%s)',
    async (safe) => {
      mocks.usesMacOSSafeSaveV2.mockReturnValue(safe)
      fileOnDisk = '# Before\r\n'
      mocks.readMarkdownFile.mockImplementation(async () => ({
        path,
        markdown: fileOnDisk,
        lineEnding: 'crlf',
        hasBom: true,
      }))
      const write = async (document: { markdown: string }) => {
        fileOnDisk = document.markdown.replace(/\r\n|\r|\n/g, '\r\n')
        return { ...document }
      }
      mocks.writeMarkdownFile.mockImplementation(write)
      mocks.writeMarkdownFileSafely.mockImplementation(write)
      let session = await openSavedDocument()
      act(() => updateActive(session, '# First\n'))
      await act(async () => {
        expect(await session.result.current.saveDocument()).toBe(true)
      })
      act(() => updateActive(session, '# Second\n'))
      await act(async () => {
        notifyChange?.()
      })
      expect(session.result.current.externalChange).toBeNull()
      await act(async () => {
        expect(await session.result.current.saveDocument()).toBe(true)
      })
      expect(fileOnDisk).toBe('# Second\r\n')
      expect(session.result.current.document.hasBom).toBe(true)
      await act(async () => {
        notifyChange?.()
      })
      expect(session.result.current.document.isDirty).toBe(false)
      vi.useFakeTimers()
      act(() => updateActive(session, '# Auto\n'))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
      })
      expect(fileOnDisk).toBe('# Auto\r\n')
      expect(session.result.current.externalChange).toBeNull()
      session.unmount()
      vi.useRealTimers()
      session = await openSavedDocument()
      expect(session.result.current.document.markdown).toBe('# Auto\r\n')
      expect(session.result.current.document.hasBom).toBe(true)
      act(() => updateActive(session, '# Third\n'))
      fileOnDisk = '# External\r\n'
      await act(async () => {
        expect(await session.result.current.saveDocument()).toBe(false)
      })
      expect(session.result.current.externalChange).toBe('pending')
      expect(fileOnDisk).toBe('# External\r\n')
      session.unmount()
    },
  )

  it.each([false, true])(
    'treats a BOM-only external edit as a conflict (watch=%s)',
    async (watch) => {
      const session = await openSavedDocument()
      act(() => updateActive(session, '# Local\n'))
      mocks.readMarkdownFile.mockImplementation(async () => ({
        path,
        markdown: fileOnDisk,
        lineEnding: 'lf',
        hasBom: true,
      }))
      if (watch) {
        await act(async () => notifyChange?.())
        await waitFor(() => expect(session.result.current.externalChange).toBe('pending'))
      }
      await act(async () => {
        expect(await session.result.current.saveDocument()).toBe(false)
      })
      expect(session.result.current.externalChange).toBe('pending')
      expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    },
  )

  it('cancels Quick Open A without surfacing its late failure', async () => {
    const session = renderHook(() => useDocumentSession())
    const controller = new AbortController()
    let reject!: (reason: Error) => void
    mocks.recoverAndReadMarkdownFile.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    )
    let opening!: Promise<boolean>
    act(() => {
      opening = session.result.current.openDocumentAtPath('/A.md', {
        signal: controller.signal,
        reportError: false,
      })
    })
    controller.abort()
    await act(async () => {
      reject(new Error('late failure'))
      expect(await opening).toBe(false)
    })
    expect(session.result.current.tabs).toHaveLength(0)
    expect(session.result.current.openError).toBeNull()
  })

  it('keeps B active when cancelled A finally succeeds, preserving independent opens', async () => {
    const session = renderHook(() => useDocumentSession())
    const controller = new AbortController()
    let resolve!: (file: {
      path: string
      markdown: string
      lineEnding: 'lf'
      hasBom: boolean
    }) => void
    mocks.recoverAndReadMarkdownFile
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done
          }),
      )
      .mockResolvedValueOnce({ path: '/B.md', markdown: '# B', lineEnding: 'lf', hasBom: false })
    let opening!: Promise<boolean>
    act(() => {
      opening = session.result.current.openDocumentAtPath('/A.md', {
        signal: controller.signal,
        reportError: false,
      })
    })
    controller.abort()
    await act(async () => {
      await session.result.current.openDocumentAtPath('/B.md')
    })
    const b = session.result.current.activeTabId
    await act(async () => {
      resolve({ path: '/A.md', markdown: '# A', lineEnding: 'lf', hasBom: false })
      expect(await opening).toBe(false)
    })
    expect(session.result.current.activeTabId).toBe(b)
    expect(session.result.current.tabs.map((t) => t.document.path)).toEqual(['/B.md'])
    expect(session.result.current.openError).toBeNull()
  })

  it('reports a Finder startup failure without creating a savable empty tab', async () => {
    const session = renderHook(() => useDocumentSession())
    mocks.recoverAndReadMarkdownFile.mockRejectedValueOnce(new Error('missing launch file'))
    await act(async () => {
      await session.result.current.restoreStartupSession(
        { openDocumentPaths: [], activeDocumentPath: null },
        '/missing.md',
      )
    })
    expect(session.result.current.tabs).toHaveLength(0)
    expect(session.result.current.openError).toContain('/missing.md')
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it('cancels Source close back to its input, preserves composition protection, then resumes the pending save on settlement', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    await act(async () => {
      await session.result.current.setSourceMode(id, true)
    })
    const panel = document.createElement('section')
    panel.id = `document-panel-${id}`
    const hiddenVisual = document.createElement('div')
    hiddenVisual.className = 'ProseMirror'
    hiddenVisual.tabIndex = 0
    const source = document.createElement('div')
    source.className = 'source-editor'
    const field = document.createElement('textarea')
    source.append(field)
    panel.append(hiddenVisual, source)
    document.body.append(panel)
    try {
      vi.useFakeTimers()
      const origin = originFor(session, id)
      act(() => session.result.current.updateComposition(origin, { phase: 'composing' }))
      let save!: Promise<boolean>
      act(() => {
        save = session.result.current.saveDocument()
        session.result.current.requestCloseTab(id)
      })
      expect(session.result.current.closingTabId).toBe(id)
      act(() => session.result.current.cancelCloseTab())
      await act(async () => vi.advanceTimersByTimeAsync(0))
      expect(field).toHaveFocus()
      expect(session.result.current.isComposing).toBe(true)
      expect(session.result.current.closingTabId).toBeNull()
      expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
      act(() => {
        session.result.current.updateSource(origin, '# Confirmed source')
        session.result.current.updateComposition(origin, {
          phase: 'settled',
          markdown: '# Confirmed source',
        })
      })
      await act(async () => {
        expect(await save).toBe(true)
      })
      expect(fileOnDisk).toBe('# Confirmed source')
      expect(session.result.current.tabs).toHaveLength(1)
      expect(session.result.current.isComposing).toBe(false)
    } finally {
      panel.remove()
    }
  })

  it('coordinates all tabs, flushes delayed edits, rejects repeated requests and cancels safely', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => session.result.current.createNewDocument())
    const first = session.result.current.activeTabId!
    act(() =>
      session.result.current.registerFlush(first, () => {
        const tab = session.result.current.tabs.find((tab) => tab.id === first)!
        session.result.current.updateMarkdown(
          { tabId: first, documentId: tab.document.id, path: null },
          '刚确认的中文',
        )
        return true
      }),
    )
    act(() => session.result.current.createNewDocument())
    const complete = vi.fn(async () => undefined)
    act(() => {
      expect(session.result.current.requestCloseAll(complete)).toBe(true)
      expect(session.result.current.requestCloseAll(complete)).toBe(false)
    })
    expect(session.result.current.closingTabId).toBe(first)
    expect(session.result.current.document.markdown).toBe('刚确认的中文')
    expect(complete).not.toHaveBeenCalled()
    act(() => session.result.current.cancelCloseTab())
    expect(session.result.current.activeTabId).toBe(first)
    expect(session.result.current.tabs).toHaveLength(2)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    await act(async () => {
      await session.result.current.discardAndCloseTab()
    })
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1))
  })

  it('unlocks native coordination after completion failure and allows another request', async () => {
    const session = renderHook(() => useDocumentSession())
    const failed = vi.fn()
    const complete = vi.fn().mockRejectedValue(new Error('settings write failed'))
    act(() => {
      session.result.current.requestCloseAll(complete, failed)
    })
    await waitFor(() => expect(failed).toHaveBeenCalledOnce())
    expect(session.result.current.closePending).toBe(false)
    const retry = vi.fn().mockResolvedValue(undefined)
    act(() => {
      expect(session.result.current.requestCloseAll(retry)).toBe(true)
    })
    await waitFor(() => expect(retry).toHaveBeenCalledOnce())
  })

  it('does not complete native close after a failed write and allows retry', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, 'latest'))
    const complete = vi.fn(async () => undefined)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    mocks.writeMarkdownFile.mockRejectedValueOnce(new Error('disk full'))
    await act(async () => {
      await session.result.current.saveAndCloseTab()
    })
    expect(complete).not.toHaveBeenCalled()
    expect(session.result.current.document.markdown).toBe('latest')
    expect(session.result.current.saveError).toContain('disk full')
    await act(async () => {
      await session.result.current.saveAndCloseTab()
    })
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1))
    expect(session.result.current.tabs).toHaveLength(1)
  })

  it('flushes the current editor before explicit save without waiting for a listener', async () => {
    const session = await openSavedDocument()
    act(() =>
      session.result.current.registerFlush(session.result.current.activeTabId!, () => {
        updateActive(session, '最后一次修改')
        return true
      }),
    )
    await act(async () => {
      await session.result.current.saveDocument()
    })
    expect(fileOnDisk).toBe('最后一次修改')
  })

  it('does not write an untouched document merely because Save is requested', async () => {
    const session = await openSavedDocument()
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(true)
    })
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it('ignores an older watcher read that finishes after a newer external version', async () => {
    const session = await openSavedDocument()
    type File = { path: string; markdown: string; lineEnding: 'lf'; hasBom: boolean }
    const reads: ((file: File) => void)[] = []
    mocks.recoverAndReadMarkdownFile.mockImplementation(
      () => new Promise<File>((resolve) => reads.push(resolve)),
    )
    act(() => {
      notifyChange?.()
      notifyChange?.()
    })
    await act(async () => {
      reads[1]({ path, markdown: '# Newer', lineEnding: 'lf', hasBom: false })
    })
    await act(async () => {
      reads[0]({ path, markdown: '# Older', lineEnding: 'lf', hasBom: false })
    })
    expect(session.result.current.document.markdown).toBe('# Newer')
    expect(session.result.current.document.persistedMarkdown).toBe('# Newer')
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it('clears pending-save feedback when edits return to the persisted content', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Changed'))
    act(() => updateActive(session, '# Before\n'))
    expect(session.result.current.document.isDirty).toBe(false)
    expect(session.result.current.tabs[0].saveFeedback).toBe('idle')
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it('retains an explicitly discarded draft if its recovery copy cannot be removed, then allows retry', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, 'Keep until the recovery copy is actually removed'))
    act(() => session.result.current.requestCloseTab(session.result.current.activeTabId!))
    draftMocks.queueDraft.mockRejectedValueOnce(new Error('recovery directory is read-only'))
    await act(async () => {
      await session.result.current.discardAndCloseTab()
    })
    expect(session.result.current.tabs).toHaveLength(1)
    expect(session.result.current.closingTabId).toBe(session.result.current.activeTabId)
    expect(session.result.current.error).toContain('read-only')
    await act(async () => {
      await session.result.current.discardAndCloseTab()
    })
    expect(session.result.current.tabs).toHaveLength(0)
  })

  it('does not forget a successful first save until recovery cleanup succeeds', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, 'first saved content'))
    mocks.pickMarkdownSavePath.mockResolvedValueOnce('/tmp/first-save.md')
    draftMocks.queueDraft.mockRejectedValueOnce(new Error('cleanup denied'))
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(false)
    })
    expect(session.result.current.document.path).toBe('/tmp/first-save.md')
    expect(session.result.current.document.isDirty).toBe(false)
    expect(session.result.current.document.recoveryId).toBeTruthy()
    expect(session.result.current.error).toContain('cleanup denied')
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(true)
    })
    expect(session.result.current.document.recoveryId).toBeUndefined()
    expect(session.result.current.error).toBeNull()
    expect(mocks.writeMarkdownFile).toHaveBeenCalledTimes(1)
  })

  it('retains earlier saved tabs and later dirty tabs when a multi-document quit fails and is cancelled', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, 'first'))
    const first = session.result.current.activeTabId!
    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, 'second'))
    const second = session.result.current.activeTabId!
    mocks.pickMarkdownSavePath
      .mockResolvedValueOnce('/tmp/first.md')
      .mockResolvedValueOnce('/tmp/second.md')
    const complete = vi.fn().mockResolvedValue(undefined)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    await act(async () => {
      await session.result.current.saveAndCloseTab()
    })
    expect(session.result.current.closingTabId).toBe(second)
    mocks.writeMarkdownFile.mockRejectedValueOnce(new Error('disk full'))
    await act(async () => {
      await session.result.current.saveAndCloseTab()
    })
    expect(session.result.current.saveError).toContain('disk full')
    act(() => session.result.current.cancelCloseTab())
    expect(session.result.current.activeTabId).toBe(second)
    expect(session.result.current.tabs.find((tab) => tab.id === first)?.document).toMatchObject({
      path: '/tmp/first.md',
      isDirty: false,
    })
    expect(session.result.current.tabs.find((tab) => tab.id === second)?.document).toMatchObject({
      markdown: 'second',
      isDirty: true,
    })
    expect(complete).not.toHaveBeenCalled()
  })

  it('keeps editor edits made during a write dirty even before their delayed publication', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Snapshot'))
    let release!: () => void
    mocks.writeMarkdownFile.mockImplementationOnce(async (document) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      fileOnDisk = document.markdown
      return document
    })
    let save!: Promise<boolean>
    act(() => {
      save = session.result.current.saveDocument()
    })
    await waitFor(() => expect(release).toBeTypeOf('function'))
    act(() =>
      session.result.current.registerFlush(session.result.current.activeTabId!, () => {
        updateActive(session, '# Latest editor-only edit')
        return true
      }),
    )
    await act(async () => {
      release()
      await save
    })
    expect(fileOnDisk).toBe('# Snapshot')
    expect(session.result.current.document.markdown).toBe('# Latest editor-only edit')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.saveFeedback).toBe('pending')
  })

  it('flushes editor-only edits before deciding whether an external change can reload', async () => {
    const session = await openSavedDocument()
    act(() =>
      session.result.current.registerFlush(session.result.current.activeTabId!, () => {
        updateActive(session, '# Unpublished local edit')
        return true
      }),
    )
    fileOnDisk = '# External replacement'
    await act(async () => {
      notifyChange?.()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(session.result.current.document.markdown).toBe('# Unpublished local edit')
    expect(session.result.current.externalChange).toBe('pending')
    expect(session.result.current.document.editorVersion).toBe(0)
  })

  it('does not return to a stale path when Cmd+S queues behind Save As', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Copy'))
    const target = '/tmp/new-destination.md'
    mocks.pickMarkdownSavePath.mockResolvedValueOnce(target)
    let release!: () => void
    mocks.writeMarkdownFile.mockImplementationOnce(async (document) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return document
    })
    let copy!: Promise<boolean>, save!: Promise<boolean>
    act(() => {
      copy = session.result.current.saveAsDocument()
    })
    await waitFor(() => expect(release).toBeTypeOf('function'))
    act(() => {
      save = session.result.current.saveDocument()
    })
    await act(async () => {
      await Promise.resolve()
      release()
      await copy
      await save
    })
    expect(session.result.current.document.path).toBe(target)
    expect(mocks.writeMarkdownFile).toHaveBeenCalledTimes(1)
  })

  it('shares one native picker for repeated saves of the same unnamed document', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, 'unnamed'))
    let pick!: (value: string | null) => void
    mocks.pickMarkdownSavePath.mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          pick = resolve
        }),
    )
    let one!: Promise<boolean>, two!: Promise<boolean>
    act(() => {
      one = session.result.current.saveDocument()
      two = session.result.current.saveDocument()
    })
    await waitFor(() => expect(pick).toBeTypeOf('function'))
    expect(mocks.pickMarkdownSavePath).toHaveBeenCalledTimes(1)
    await act(async () => {
      pick(null)
      await Promise.all([one, two])
    })
  })

  it('keeps a document open when watcher registration is denied', async () => {
    mocks.watchMarkdownFile.mockRejectedValueOnce(new Error('forbidden path: /tmp/milo-note.md'))
    const session = renderHook(() => useDocumentSession())

    await act(async () => {
      await session.result.current.openDocumentAtPath(path)
    })

    await waitFor(() => expect(session.result.current.watchState).toBe('unavailable'))
    expect(session.result.current.document.markdown).toBe('# Before\n')
    expect(session.result.current.document.isDirty).toBe(false)
    expect(session.result.current.error).toBeNull()
    expect(session.result.current.saveError).toBeNull()
    expect(session.result.current.watchError).toContain('forbidden path')
    expect(session.result.current.closingTabId).toBeNull()
  })

  it('keeps a successful disk save successful when watcher setup is unavailable', async () => {
    mocks.watchMarkdownFile.mockRejectedValueOnce(new Error('allow-watch denied'))
    const session = renderHook(() => useDocumentSession())

    await act(async () => {
      await session.result.current.openDocumentAtPath(path)
    })
    await waitFor(() => expect(session.result.current.watchState).toBe('unavailable'))

    act(() => updateActive(session, '# Saved while unwatched'))
    await act(async () => {
      await expect(session.result.current.saveDocument()).resolves.toBe(true)
    })

    expect(session.result.current.document.isDirty).toBe(false)
    expect(session.result.current.saveFeedback).toBe('saved')
    expect(session.result.current.saveError).toBeNull()
    expect(session.result.current.watchState).toBe('unavailable')
  })

  it('closes normally after a watcher denial and a successful save', async () => {
    mocks.watchMarkdownFile.mockRejectedValueOnce(new Error('allow-watch denied'))
    const session = renderHook(() => useDocumentSession())

    await act(async () => {
      await session.result.current.openDocumentAtPath(path)
    })
    await waitFor(() => expect(session.result.current.watchState).toBe('unavailable'))

    act(() => updateActive(session, '# Close after save'))
    await act(async () => {
      await session.result.current.saveDocument()
    })
    act(() => session.result.current.requestCloseTab(session.result.current.activeTabId!))

    expect(session.result.current.tabs).toHaveLength(0)
    expect(session.result.current.closingTabId).toBeNull()
  })

  it('keeps the close guard for a real disk save failure', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Keep local'))
    mocks.writeMarkdownFile.mockRejectedValueOnce(new Error('Disk full'))

    await act(async () => {
      await session.result.current.saveDocument()
    })

    expect(session.result.current.saveError).toBe('Disk full')
    act(() => session.result.current.requestCloseTab(session.result.current.activeTabId!))
    expect(session.result.current.closingTabId).toBe(session.result.current.activeTabId)
  })

  it('marks a normally registered watcher active', async () => {
    const session = await openSavedDocument()
    expect(session.result.current.watchState).toBe('active')
    expect(session.result.current.watchError).toBeNull()
  })

  function updateActive(
    session: { result: { current: ReturnType<typeof useDocumentSession> } },
    markdown: string,
  ) {
    const tab = session.result.current.tabs.find(
      (item) => item.id === session.result.current.activeTabId,
    )!
    session.result.current.updateMarkdown(
      { tabId: tab.id, documentId: tab.document.id, path: tab.document.path },
      markdown,
    )
  }

  function originFor(
    session: { result: { current: ReturnType<typeof useDocumentSession> } },
    tabId: number,
  ) {
    const tab = session.result.current.tabs.find((item) => item.id === tabId)!
    return { tabId: tab.id, documentId: tab.document.id, path: tab.document.path }
  }

  it('starts with no document session and returns to that state after closing the last tab', () => {
    const session = renderHook(() => useDocumentSession())

    expect(session.result.current.tabs).toHaveLength(0)
    expect(session.result.current.activeTabId).toBeNull()
    expect(mocks.watchMarkdownFile).not.toHaveBeenCalled()
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()

    act(() => session.result.current.createNewDocument())
    expect(session.result.current.tabs).toHaveLength(1)
    expect(session.result.current.activeTabId).not.toBeNull()

    act(() => session.result.current.requestCloseTab(session.result.current.activeTabId!))
    expect(session.result.current.tabs).toHaveLength(0)
    expect(session.result.current.activeTabId).toBeNull()
  })

  it('auto-saves a changed saved document, but never writes an unsaved document', async () => {
    const unsaved = renderHook(() => useDocumentSession())

    act(() => {
      unsaved.result.current.createNewDocument()
    })
    act(() => {
      updateActive(unsaved, '# Draft')
    })
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    unsaved.unmount()

    const session = await openSavedDocument()
    vi.useFakeTimers()
    act(() => {
      updateActive(session, '# After')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })

    expect(mocks.writeMarkdownFile).toHaveBeenCalledWith(
      expect.objectContaining({
        path,
        markdown: '# After',
      }),
    )
    expect(session.result.current.document.isDirty).toBe(false)
    expect(session.result.current.saveFeedback).toBe('saved')
    vi.useRealTimers()
  })

  it('creates a new macOS document through Safe Save without using the atomic replacement writer', async () => {
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    mocks.pickMarkdownSavePath.mockResolvedValue('/tmp/new.md')
    const session = renderHook(() => useDocumentSession())

    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, '# New'))
    await act(async () => {
      await session.result.current.saveDocument()
    })

    expect(mocks.writeMarkdownFileSafely).toHaveBeenCalledWith(
      { path: '/tmp/new.md', markdown: '# New', lineEnding: 'lf', hasBom: false },
      null,
    )
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    expect(session.result.current.document.isDirty).toBe(false)
  })

  it.each(['manual', 'autosave'])(
    'passes the persisted Windows disk version for %s',
    async (kind) => {
      mocks.usesWindowsSaveGuard.mockReturnValue(true)
      const session = await openSavedDocument()
      if (kind === 'autosave') vi.useFakeTimers()
      act(() => updateActive(session, '# Windows local\n'))
      await act(async () => {
        if (kind === 'autosave') await vi.advanceTimersByTimeAsync(1100)
        else expect(await session.result.current.saveDocument()).toBe(true)
      })
      expect(mocks.writeMarkdownFile).toHaveBeenCalledWith(
        { path, markdown: '# Windows local\n', lineEnding: 'lf', hasBom: false },
        { path, markdown: '# Before\n', lineEnding: 'lf', hasBom: false },
      )
      expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()
      expect(session.result.current.document.isDirty).toBe(false)
    },
  )

  it('keeps Windows native conflicts dirty and refreshes the disk version for explicit overwrite', async () => {
    mocks.usesWindowsSaveGuard.mockReturnValue(true)
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Local\n'))
    mocks.writeMarkdownFile.mockRejectedValueOnce(
      new Error(
        'Markdown external change conflict: disk bytes no longer match the session version.',
      ),
    )
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(false)
    })
    expect(session.result.current.externalChange).toBe('pending')
    expect(session.result.current.document.markdown).toBe('# Local\n')
    expect(session.result.current.document.persistedMarkdown).toBe('# Before\n')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.saveError).toBeNull()
    fileOnDisk = '# External\n'
    await act(async () => {
      expect(await session.result.current.overwriteExternalChange()).toBe(true)
    })
    expect(mocks.writeMarkdownFile).toHaveBeenLastCalledWith(
      { path, markdown: '# Local\n', lineEnding: 'lf', hasBom: false },
      { path, markdown: '# External\n', lineEnding: 'lf', hasBom: false },
    )
    expect(session.result.current.externalChange).toBeNull()
  })

  it('keeps explicit Windows Save As separate from an existing document baseline', async () => {
    mocks.usesWindowsSaveGuard.mockReturnValue(true)
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Selected target\n'))
    mocks.pickMarkdownSavePath.mockResolvedValueOnce('/tmp/selected-target.md')
    await act(async () => {
      expect(await session.result.current.saveAsDocument()).toBe(true)
    })
    expect(mocks.writeMarkdownFile).toHaveBeenLastCalledWith(
      {
        path: '/tmp/selected-target.md',
        markdown: '# Selected target\n',
        lineEnding: 'lf',
        hasBom: false,
      },
      null,
      true,
    )
    expect(session.result.current.document.path).toBe('/tmp/selected-target.md')
  })

  it('surfaces the actual Windows replacement error and retains dirty content and exit protection', async () => {
    mocks.usesWindowsSaveGuard.mockReturnValue(true)
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Keep unsaved\n'))
    const error = 'Could not replace Markdown file safely: Access is denied. (os error 5)'
    mocks.writeMarkdownFile.mockRejectedValueOnce(error)
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(false)
    })
    expect(session.result.current.saveError).toBe(error)
    expect(session.result.current.document.markdown).toBe('# Keep unsaved\n')
    expect(session.result.current.document.isDirty).toBe(true)
    const complete = vi.fn().mockResolvedValue(undefined)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    expect(session.result.current.closingTabId).toBe(session.result.current.activeTabId)
    expect(complete).not.toHaveBeenCalled()
    act(() => session.result.current.cancelCloseTab())
    expect(session.result.current.document.isDirty).toBe(true)
  })

  it('recovers an ordinary macOS document before load and autosaves it with the persisted disk version', async () => {
    const safePath = '/tmp/ordinary.md'
    mocks.pickMarkdownFile.mockResolvedValue(safePath)
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: '# Before\n',
      lineEnding: 'lf' as const,
      hasBom: false,
    }))

    const session = await openSavedDocument()
    vi.useFakeTimers()
    act(() => updateActive(session, '# After\n'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })

    expect(mocks.recoverAndReadMarkdownFile).toHaveBeenCalledWith(safePath)
    expect(mocks.writeMarkdownFileSafely).toHaveBeenCalledWith(
      { path: safePath, markdown: '# After\n', lineEnding: 'lf', hasBom: false },
      { path: safePath, markdown: '# Before\n', lineEnding: 'lf', hasBom: false },
    )
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    expect(session.result.current.document.isDirty).toBe(false)
  })

  it('keeps a macOS document dirty and enters the conflict flow when Rust rejects an external change', async () => {
    const safePath = '/tmp/ordinary.md'
    mocks.pickMarkdownFile.mockResolvedValue(safePath)
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: '# Before\n',
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    mocks.writeMarkdownFileSafely.mockRejectedValueOnce(
      'Safe Save external change conflict: disk content no longer matches the session version.',
    )
    const session = await openSavedDocument()

    act(() => updateActive(session, '# Local'))
    await act(async () => {
      await session.result.current.saveDocument()
    })

    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.externalChange).toBe('pending')
    expect(session.result.current.error).toBeNull()
  })

  it('ignores its own watcher event, reloads clean changes, and pauses a dirty conflict', async () => {
    const session = await openSavedDocument()

    act(() => {
      updateActive(session, '# Local')
    })
    await act(async () => {
      await session.result.current.saveDocument()
    })
    act(() => notifyChange?.())
    await waitFor(() => expect(session.result.current.externalChange).toBeNull())
    act(() => notifyChange?.())
    await waitFor(() => expect(session.result.current.notice).toBeNull())

    fileOnDisk = '# External clean'
    act(() => notifyChange?.())
    await waitFor(() => {
      expect(session.result.current.document.markdown).toBe('# External clean')
      expect(session.result.current.notice).toBe('Reloaded external change.')
    })

    act(() => {
      updateActive(session, '# Keep this local')
    })
    fileOnDisk = '# External conflict'
    act(() => notifyChange?.())
    await waitFor(() => expect(session.result.current.externalChange).toBe('pending'))

    act(() => {
      session.result.current.retainLocalChanges()
    })
    expect(session.result.current.externalChange).toBe('retained')

    await act(async () => {
      await session.result.current.overwriteExternalChange()
    })
    expect(fileOnDisk).toBe('# Keep this local')
    expect(session.result.current.externalChange).toBeNull()
  })

  it('pauses a queued autosave when a delayed watcher read finds a dirty conflict, including later retained edits', async () => {
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    const session = await openSavedDocument()
    vi.useFakeTimers()
    act(() => updateActive(session, '# Local before notification'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()

    fileOnDisk = '# External version'
    let finishRead!: (file: {
      path: string
      markdown: string
      lineEnding: 'lf'
      hasBom: boolean
    }) => void
    mocks.recoverAndReadMarkdownFile.mockImplementationOnce(
      () => new Promise((resolve) => (finishRead = resolve)),
    )
    act(() => notifyChange?.())
    act(() => updateActive(session, '# Local while watcher read is pending'))
    await act(async () => {
      finishRead({ path, markdown: fileOnDisk, lineEnding: 'lf', hasBom: false })
    })
    expect(session.result.current.externalChange).toBe('pending')
    expect(session.result.current.document.markdown).toBe('# Local while watcher read is pending')
    expect(session.result.current.document.persistedMarkdown).toBe('# Before\n')
    expect(session.result.current.document.isDirty).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(fileOnDisk).toBe('# External version')
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()

    act(() => session.result.current.retainLocalChanges())
    expect(session.result.current.externalChange).toBe('retained')
    act(() => updateActive(session, '# Retained and edited again'))
    expect(session.result.current.externalChange).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(session.result.current.externalChange).toBe('pending')
    await act(async () => {
      await expect(session.result.current.saveDocument()).resolves.toBe(false)
    })
    expect(session.result.current.externalChange).toBe('pending')
    expect(session.result.current.document.markdown).toBe('# Retained and edited again')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(fileOnDisk).toBe('# External version')
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()

    await act(async () => {
      await session.result.current.reloadExternalChange()
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(session.result.current.document.markdown).toBe('# External version')
    expect(session.result.current.document.persistedMarkdown).toBe('# External version')
    expect(session.result.current.document.isDirty).toBe(false)
    expect(session.result.current.externalChange).toBeNull()
    expect(fileOnDisk).toBe('# External version')
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it('detects an external version in a delayed autosave preflight before any watcher notification', async () => {
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    const session = await openSavedDocument()
    vi.useFakeTimers()
    let finishRead!: (file: {
      path: string
      markdown: string
      lineEnding: 'lf'
      hasBom: boolean
    }) => void
    mocks.recoverAndReadMarkdownFile.mockImplementationOnce(
      () => new Promise((resolve) => (finishRead = resolve)),
    )
    act(() => updateActive(session, '# Local autosave snapshot'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999)
    })
    expect(mocks.recoverAndReadMarkdownFile).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(mocks.recoverAndReadMarkdownFile).toHaveBeenCalledTimes(2)
    fileOnDisk = '# External during preflight'
    act(() => updateActive(session, '# New local edit during preflight'))
    await act(async () => {
      finishRead({ path, markdown: fileOnDisk, lineEnding: 'lf', hasBom: false })
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(session.result.current.externalChange).toBe('pending')
    expect(session.result.current.document.markdown).toBe('# New local edit during preflight')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(fileOnDisk).toBe('# External during preflight')
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it('writes only after explicit conflict overwrite and leaves edits during that write dirty', async () => {
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    const session = await openSavedDocument()
    vi.useFakeTimers()
    act(() => updateActive(session, '# Local choice'))
    fileOnDisk = '# External choice'
    await act(async () => notifyChange?.())
    expect(session.result.current.externalChange).toBe('pending')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()

    let finishWrite!: () => void
    mocks.writeMarkdownFileSafely.mockImplementationOnce(
      (document) =>
        new Promise((resolve) => {
          finishWrite = () => {
            fileOnDisk = document.markdown
            resolve({ ...document })
          }
        }),
    )
    let overwrite!: Promise<boolean>
    await act(async () => {
      overwrite = session.result.current.overwriteExternalChange()
    })
    expect(mocks.writeMarkdownFileSafely).toHaveBeenCalledWith(
      { path, markdown: '# Local choice', lineEnding: 'lf', hasBom: false },
      { path, markdown: '# External choice', lineEnding: 'lf', hasBom: false },
    )
    expect(fileOnDisk).toBe('# External choice')
    act(() => updateActive(session, '# New edit during explicit write'))
    await act(async () => {
      finishWrite()
      await expect(overwrite).resolves.toBe(true)
    })
    expect(fileOnDisk).toBe('# Local choice')
    expect(session.result.current.document.markdown).toBe('# New edit during explicit write')
    expect(session.result.current.document.persistedMarkdown).toBe('# Local choice')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.externalChange).toBeNull()
  })

  it('keeps both conflict versions on Save As cancellation and saves a chosen copy without changing the external file', async () => {
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    const session = await openSavedDocument()
    vi.useFakeTimers()
    act(() => updateActive(session, '# Local copy'))
    fileOnDisk = '# External original'
    await act(async () => notifyChange?.())
    expect(session.result.current.externalChange).toBe('pending')
    mocks.pickMarkdownSavePath.mockResolvedValueOnce(null)
    await act(async () => {
      await expect(session.result.current.saveAsDocument()).resolves.toBe(false)
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(session.result.current.document.path).toBe(path)
    expect(session.result.current.document.markdown).toBe('# Local copy')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.externalChange).toBe('pending')
    expect(fileOnDisk).toBe('# External original')
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()

    const copyPath = '/tmp/milo-conflict-copy.md'
    let copyOnDisk: string | null = null
    mocks.pickMarkdownSavePath.mockResolvedValueOnce(copyPath)
    mocks.writeMarkdownFileSafely.mockImplementationOnce(async (document) => {
      expect(document.path).toBe(copyPath)
      copyOnDisk = document.markdown
      return { ...document }
    })
    await act(async () => {
      await expect(session.result.current.saveAsDocument()).resolves.toBe(true)
    })
    expect(mocks.writeMarkdownFileSafely).toHaveBeenCalledWith(
      { path: copyPath, markdown: '# Local copy', lineEnding: 'lf', hasBom: false },
      null,
    )
    expect(copyOnDisk).toBe('# Local copy')
    expect(fileOnDisk).toBe('# External original')
    expect(session.result.current.document.path).toBe(copyPath)
    expect(session.result.current.document.isDirty).toBe(false)
    expect(session.result.current.externalChange).toBeNull()
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it.each(['pending', 'retained'] as const)(
    'saves a %s conflict to a new path, then watches and autosaves only that path',
    async (conflict) => {
      mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
      const files = new Map([[path, '# Before\n']])
      const callbacks = new Map<string, () => void>()
      const stops = new Map<string, ReturnType<typeof vi.fn>>()
      mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
        path: requestedPath,
        markdown: files.get(requestedPath)!,
        lineEnding: 'lf' as const,
        hasBom: false,
      }))
      mocks.watchMarkdownFile.mockImplementation(async (watchedPath, callback) => {
        callbacks.set(watchedPath, callback)
        notifyChange = callback
        const stop = vi.fn(async () => undefined)
        stops.set(watchedPath, stop)
        return stop
      })
      mocks.writeMarkdownFileSafely.mockImplementation(async (document, expected) => {
        if (expected) expect(files.get(document.path)).toBe(expected.markdown)
        else expect(files.has(document.path)).toBe(false)
        files.set(document.path, document.markdown)
        return { ...document }
      })
      const session = await openSavedDocument()
      vi.useFakeTimers()
      act(() => updateActive(session, '# Local copy'))
      files.set(path, '# External original')
      await act(async () => callbacks.get(path)?.())
      if (conflict === 'retained') act(() => session.result.current.retainLocalChanges())
      expect(session.result.current.externalChange).toBe(conflict)
      const oldCallback = callbacks.get(path)!
      const oldStop = stops.get(path)!
      const copyPath = '/tmp/new-conflict-copy.md'
      mocks.pickMarkdownSavePath.mockResolvedValueOnce(copyPath)
      await act(async () => {
        await expect(session.result.current.saveAsDocument()).resolves.toBe(true)
      })
      expect(files.get(path)).toBe('# External original')
      expect(files.get(copyPath)).toBe('# Local copy')
      expect(session.result.current.document.path).toBe(copyPath)
      expect(session.result.current.document.persistedMarkdown).toBe('# Local copy')
      expect(session.result.current.externalChange).toBeNull()
      expect(oldStop).toHaveBeenCalledTimes(1)
      expect(callbacks.has(copyPath)).toBe(true)
      const reads = mocks.recoverAndReadMarkdownFile.mock.calls.length
      await act(async () => oldCallback())
      expect(mocks.recoverAndReadMarkdownFile).toHaveBeenCalledTimes(reads)
      expect(session.result.current.document.markdown).toBe('# Local copy')
      act(() => updateActive(session, '# Copy autosave'))
      await act(async () => vi.advanceTimersByTimeAsync(1000))
      expect(files.get(copyPath)).toBe('# Copy autosave')
      expect(files.get(path)).toBe('# External original')
      expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    },
  )

  it.each(['pending', 'retained'] as const)(
    'keeps a %s conflict and its snapshot when a new-path save fails',
    async (conflict) => {
      mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
      const session = await openSavedDocument()
      act(() => updateActive(session, '# Local failed copy'))
      fileOnDisk = '# External original'
      await act(async () => notifyChange?.())
      if (conflict === 'retained') act(() => session.result.current.retainLocalChanges())
      const snapshot = { ...session.result.current.document }
      mocks.pickMarkdownSavePath.mockResolvedValueOnce('/tmp/failed-copy.md')
      mocks.writeMarkdownFileSafely.mockRejectedValueOnce(new Error('Disk full'))
      await act(async () => {
        await expect(session.result.current.saveAsDocument()).resolves.toBe(false)
      })
      expect(session.result.current.document).toEqual(snapshot)
      expect(session.result.current.externalChange).toBe(conflict)
      expect(session.result.current.saveError).toBe('Disk full')
      expect(session.result.current.saveFeedback).not.toBe('saved')
      expect(fileOnDisk).toBe('# External original')
    },
  )

  it('keeps the original-path conflict check and propagates new-target protection failures', async () => {
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Local'))
    fileOnDisk = '# External'
    await act(async () => notifyChange?.())
    mocks.pickMarkdownSavePath.mockResolvedValueOnce(path)
    await act(async () => {
      await expect(session.result.current.saveAsDocument()).resolves.toBe(false)
    })
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()
    for (const reason of [
      'Safe Save external change conflict: destination already exists',
      'Safe Save target identity changed while opening for commit.',
    ]) {
      mocks.pickMarkdownSavePath.mockResolvedValueOnce('/tmp/occupied-copy.md')
      mocks.writeMarkdownFileSafely.mockRejectedValueOnce(new Error(reason))
      const snapshot = { ...session.result.current.document }
      await act(async () => {
        await expect(session.result.current.saveAsDocument()).resolves.toBe(false)
      })
      expect(mocks.writeMarkdownFileSafely).toHaveBeenLastCalledWith(
        { path: '/tmp/occupied-copy.md', markdown: '# Local', lineEnding: 'lf', hasBom: false },
        null,
      )
      expect(session.result.current.document).toEqual(snapshot)
      expect(session.result.current.externalChange).toBe('pending')
      expect(fileOnDisk).toBe('# External')
    }
  })

  it('keeps a new-path save snapshot isolated while editing and switching tabs during its write', async () => {
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    const session = await openSavedDocument()
    const sourceId = session.result.current.activeTabId!
    act(() => updateActive(session, '# Copy snapshot'))
    fileOnDisk = '# External source'
    await act(async () => notifyChange?.())
    const copyPath = '/tmp/delayed-copy.md'
    mocks.pickMarkdownSavePath.mockResolvedValueOnce(copyPath)
    let finishWrite!: () => void
    mocks.writeMarkdownFileSafely.mockImplementationOnce((document, expected) => {
      expect(expected).toBeNull()
      return new Promise((resolve) => {
        finishWrite = () => resolve({ ...document })
      })
    })
    let save!: Promise<boolean>
    await act(async () => {
      save = session.result.current.saveAsDocument()
    })
    const origin = originFor(session, sourceId)
    act(() => session.result.current.updateMarkdown(origin, '# New edit during copy'))
    act(() => session.result.current.createNewDocument())
    const otherId = session.result.current.activeTabId
    await act(async () => {
      finishWrite()
      await expect(save).resolves.toBe(true)
    })
    const source = session.result.current.tabs.find((tab) => tab.id === sourceId)!
    expect(source.document.path).toBe(copyPath)
    expect(source.document.markdown).toBe('# New edit during copy')
    expect(source.document.persistedMarkdown).toBe('# Copy snapshot')
    expect(source.document.isDirty).toBe(true)
    expect(source.document.revision).toBeGreaterThan(0)
    expect(session.result.current.activeTabId).toBe(otherId)
    expect(session.result.current.document.path).toBeNull()
    expect(fileOnDisk).toBe('# External source')
  })

  it.each([0, 500])(
    'blocks autosave and manual save when composition starts after %sms',
    async (delay) => {
      const session = await openSavedDocument()
      vi.useFakeTimers()
      const origin = originFor(session, session.result.current.activeTabId!)
      if (delay) act(() => updateActive(session, '# Confirmed pending edit'))
      await act(async () => vi.advanceTimersByTimeAsync(delay))
      act(() => session.result.current.updateComposition(origin, { phase: 'composing' }))
      act(() => session.result.current.updateMarkdown(origin, '# Confirmed pending edit ni hao'))
      mocks.pickMarkdownSavePath.mockResolvedValueOnce(null)
      let pendingSave!: Promise<boolean>
      let pendingSaveAs!: Promise<boolean>
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
        pendingSave = session.result.current.saveDocument()
        pendingSaveAs = session.result.current.saveAsDocument()
      })
      expect(fileOnDisk).toBe('# Before\n')
      expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
      expect(mocks.pickMarkdownSavePath).not.toHaveBeenCalled()
      act(() => session.result.current.requestCloseTab(origin.tabId))
      await act(async () => session.result.current.saveAndCloseTab())
      expect(session.result.current.closingTabId).toBe(origin.tabId)
      expect(session.result.current.tabs).toHaveLength(1)
      act(() =>
        session.result.current.updateComposition(origin, {
          phase: 'settled',
          markdown: '# Confirmed pending edit 你好',
        }),
      )
      await act(async () => {
        await expect(pendingSave).resolves.toBe(true)
        await expect(pendingSaveAs).resolves.toBe(false)
        await vi.advanceTimersByTimeAsync(1000)
      })
      expect(fileOnDisk).toBe('# Confirmed pending edit 你好')
      expect(session.result.current.document.isDirty).toBe(false)
    },
  )

  it('saves confirmed edits after cancellation and does not block another tab', async () => {
    const files = new Map([
      [path, '# Before\n'],
      ['/tmp/other.md', '# Other\n'],
    ])
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: files.get(requestedPath)!,
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    mocks.writeMarkdownFile.mockImplementation(async (document) => {
      files.set(document.path, document.markdown)
      return { ...document }
    })
    const session = await openSavedDocument()
    const source = originFor(session, session.result.current.activeTabId!)
    await act(async () => session.result.current.openDocumentAtPath('/tmp/other.md'))
    const other = originFor(session, session.result.current.activeTabId!)
    vi.useFakeTimers()
    act(() => session.result.current.updateMarkdown(source, '# Confirmed edit'))
    await act(async () => vi.advanceTimersByTimeAsync(500))
    act(() => session.result.current.updateComposition(source, { phase: 'composing' }))
    act(() => session.result.current.updateMarkdown(source, '# Confirmed edit ni hao'))
    act(() => session.result.current.updateMarkdown(other, '# Other saved independently'))
    await act(async () => vi.advanceTimersByTimeAsync(2000))
    expect(files.get(path)).toBe('# Before\n')
    expect(files.get('/tmp/other.md')).toBe('# Other saved independently')
    act(() =>
      session.result.current.updateComposition(source, {
        phase: 'settled',
        markdown: '# Confirmed edit',
      }),
    )
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(files.get(path)).toBe('# Confirmed edit')
    act(() => session.result.current.updateMarkdown(source, '# After cancellation'))
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(files.get(path)).toBe('# After cancellation')
    expect(
      session.result.current.tabs.find((tab) => tab.id === source.tabId)?.document.isDirty,
    ).toBe(false)
  })

  it('rechecks composition after an asynchronous save preflight', async () => {
    const session = await openSavedDocument()
    const origin = originFor(session, session.result.current.activeTabId!)
    act(() => updateActive(session, '# Confirmed snapshot'))
    let finishRead!: () => void
    mocks.recoverAndReadMarkdownFile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = () =>
            resolve({ path, markdown: '# Before\n', lineEnding: 'lf', hasBom: false })
        }),
    )
    let save!: Promise<boolean>
    await act(async () => {
      save = session.result.current.saveDocument()
    })
    act(() => session.result.current.updateComposition(origin, { phase: 'composing' }))
    act(() => updateActive(session, '# Confirmed snapshot ni hao'))
    await act(async () => {
      finishRead()
      await expect(save).resolves.toBe(false)
    })
    expect(fileOnDisk).toBe('# Before\n')
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it('finishes an already-started confirmed write without marking an active composition saved or closing it', async () => {
    const session = await openSavedDocument()
    const origin = originFor(session, session.result.current.activeTabId!)
    act(() => updateActive(session, '# Confirmed snapshot'))
    act(() => session.result.current.requestCloseTab(origin.tabId))
    let finishWrite!: () => void
    mocks.writeMarkdownFile.mockImplementationOnce(
      (document) =>
        new Promise((resolve) => {
          finishWrite = () => {
            fileOnDisk = document.markdown
            resolve({ ...document })
          }
        }),
    )
    let close!: Promise<void>
    await act(async () => {
      close = session.result.current.saveAndCloseTab()
    })
    expect(mocks.writeMarkdownFile).toHaveBeenCalledTimes(1)
    act(() => session.result.current.updateComposition(origin, { phase: 'composing' }))
    // Even before the 200ms listener forwards new text, the active composition
    // must keep the tab dirty and prevent a close on the older write completion.
    await act(async () => {
      finishWrite()
      await close
    })
    expect(fileOnDisk).toBe('# Confirmed snapshot')
    expect(session.result.current.tabs).toHaveLength(1)
    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.saveFeedback).not.toBe('saved')
    expect(session.result.current.closingTabId).toBe(origin.tabId)
    act(() => updateActive(session, '# Confirmed snapshot ni hao'))
    act(() =>
      session.result.current.updateComposition(origin, {
        phase: 'settled',
        markdown: '# Confirmed snapshot 你好',
      }),
    )
    expect(session.result.current.document.isDirty).toBe(true)
    await act(async () => session.result.current.saveAndCloseTab())
    expect(fileOnDisk).toBe('# Confirmed snapshot 你好')
    expect(session.result.current.tabs).toHaveLength(0)
  })

  it('returns to clean after cancelling a composition back to an already-written snapshot', async () => {
    const session = await openSavedDocument()
    const origin = originFor(session, session.result.current.activeTabId!)
    act(() => updateActive(session, '# Confirmed snapshot'))
    await act(async () => session.result.current.saveDocument())
    act(() => session.result.current.updateComposition(origin, { phase: 'composing' }))
    act(() => updateActive(session, '# Confirmed snapshot ni hao'))
    act(() =>
      session.result.current.updateComposition(origin, {
        phase: 'settled',
        markdown: '# Confirmed snapshot',
      }),
    )
    expect(session.result.current.document.isDirty).toBe(false)
    expect(fileOnDisk).toBe('# Confirmed snapshot')
  })

  it('reloads the external version on request and preserves local text after a write failure', async () => {
    const session = await openSavedDocument()

    act(() => {
      updateActive(session, '# Local')
    })
    fileOnDisk = '# External'
    act(() => notifyChange?.())
    await waitFor(() => expect(session.result.current.externalChange).toBe('pending'))

    await act(async () => {
      await session.result.current.reloadExternalChange()
    })
    expect(session.result.current.document.markdown).toBe('# External')
    expect(session.result.current.document.isDirty).toBe(false)

    act(() => {
      updateActive(session, '# Recoverable local text')
    })
    mocks.writeMarkdownFile.mockRejectedValueOnce(new Error('Disk full'))
    await act(async () => {
      await session.result.current.saveDocument()
    })
    expect(session.result.current.document.markdown).toBe('# Recoverable local text')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.error).toBe('Disk full')

    act(() => {
      session.result.current.requestCloseTab(session.result.current.activeTabId!)
    })
    expect(session.result.current.closingTabId).toBe(session.result.current.activeTabId)
    act(() => {
      session.result.current.cancelCloseTab()
    })
    expect(session.result.current.closingTabId).toBeNull()
  })

  it('keeps document state isolated while switching and closing tabs', async () => {
    const paths = ['/tmp/first.md', '/tmp/second.md']
    const files = new Map([
      [paths[0], '# First'],
      [paths[1], '# Second'],
    ])
    mocks.pickMarkdownFile.mockResolvedValueOnce(paths[0]).mockResolvedValueOnce(paths[1])
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: files.get(requestedPath) ?? '',
      lineEnding: 'lf' as const,
      hasBom: false,
    }))

    const session = renderHook(() => useDocumentSession())
    await act(async () => {
      await session.result.current.openDocument()
      await session.result.current.openDocument()
    })

    const firstTab = session.result.current.tabs.find((tab) => tab.document.path === paths[0])!
    const secondTab = session.result.current.tabs.find((tab) => tab.document.path === paths[1])!
    expect(session.result.current.tabs).toHaveLength(2)

    act(() => {
      session.result.current.selectTab(firstTab.id)
    })
    act(() => {
      updateActive(session, '# First local')
    })
    act(() => {
      session.result.current.selectTab(secondTab.id)
    })
    act(() => {
      updateActive(session, '# Second local')
    })

    expect(
      session.result.current.tabs.find((tab) => tab.id === firstTab.id)?.document.markdown,
    ).toBe('# First local')
    expect(
      session.result.current.tabs.find((tab) => tab.id === secondTab.id)?.document.markdown,
    ).toBe('# Second local')

    act(() => {
      session.result.current.requestCloseTab(firstTab.id)
    })
    expect(session.result.current.closingTabId).toBe(firstTab.id)
    await act(async () => {
      await session.result.current.discardAndCloseTab()
    })

    expect(session.result.current.tabs.find((tab) => tab.id === firstTab.id)).toBeUndefined()
    expect(
      session.result.current.tabs.find((tab) => tab.id === secondTab.id)?.document.markdown,
    ).toBe('# Second local')
  })

  it('routes a delayed editor callback to its origin, not the tab selected meanwhile', async () => {
    const paths = ['/tmp/origin-a.md', '/tmp/origin-b.md']
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: requestedPath === paths[0] ? 'A0' : 'B0',
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    const session = renderHook(() => useDocumentSession())
    await act(async () => {
      await session.result.current.openDocumentAtPath(paths[0])
      await session.result.current.openDocumentAtPath(paths[1])
    })
    const tabA = session.result.current.tabs.find((tab) => tab.document.path === paths[0])!
    const tabB = session.result.current.tabs.find((tab) => tab.document.path === paths[1])!
    const originA = originFor(session, tabA.id)

    act(() => session.result.current.selectTab(tabB.id))
    act(() => session.result.current.updateMarkdown(originA, 'A1'))

    expect(session.result.current.tabs.find((tab) => tab.id === tabA.id)?.document.markdown).toBe(
      'A1',
    )
    expect(session.result.current.tabs.find((tab) => tab.id === tabB.id)?.document.markdown).toBe(
      'B0',
    )
  })

  it('autosaves the originating file after a tab switch and preserves byte-for-byte isolation on disk', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'milo-origin-autosave-'))
    const paths = [join(directory, 'A.md'), join(directory, 'B.md')]
    writeFileSync(paths[0], 'A0\n', 'utf8')
    writeFileSync(paths[1], 'B0\n', 'utf8')
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: readFileSync(requestedPath, 'utf8'),
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    mocks.writeMarkdownFile.mockImplementation(async (document) => {
      writeFileSync(document.path, document.markdown, 'utf8')
      return { ...document }
    })
    const session = renderHook(() => useDocumentSession())
    try {
      await act(async () => {
        await session.result.current.openDocumentAtPath(paths[0])
        await session.result.current.openDocumentAtPath(paths[1])
      })
      const tabA = session.result.current.tabs.find((tab) => tab.document.path === paths[0])!
      const tabB = session.result.current.tabs.find((tab) => tab.document.path === paths[1])!
      vi.useFakeTimers()
      act(() => session.result.current.updateMarkdown(originFor(session, tabA.id), 'A1'))
      act(() => session.result.current.selectTab(tabB.id))

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1100)
      })

      expect(readFileSync(paths[0], 'utf8')).toBe('A1')
      expect(readFileSync(paths[1], 'utf8')).toBe('B0\n')
      expect(session.result.current.tabs.find((tab) => tab.id === tabB.id)?.document.markdown).toBe(
        'B0\n',
      )
    } finally {
      vi.useRealTimers()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('ignores stale callbacks and cancels pending autosave after their origin tab closes', async () => {
    const paths = ['/tmp/closed-a.md', '/tmp/closed-b.md']
    const disk = new Map([
      [paths[0], 'A0'],
      [paths[1], 'B0'],
    ])
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: disk.get(requestedPath)!,
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    mocks.writeMarkdownFile.mockImplementation(async (document) => {
      disk.set(document.path, document.markdown)
      return { ...document }
    })
    const session = renderHook(() => useDocumentSession())
    await act(async () => {
      await session.result.current.openDocumentAtPath(paths[0])
      await session.result.current.openDocumentAtPath(paths[1])
    })
    const tabA = session.result.current.tabs.find((tab) => tab.document.path === paths[0])!
    const tabB = session.result.current.tabs.find((tab) => tab.document.path === paths[1])!
    const originA = originFor(session, tabA.id)
    vi.useFakeTimers()
    act(() => session.result.current.updateMarkdown(originA, 'A1'))
    act(() => session.result.current.requestCloseTab(tabA.id))
    await act(async () => {
      await session.result.current.discardAndCloseTab()
    })
    act(() => session.result.current.updateMarkdown(originA, 'stale A'))
    await act(async () => {
      await expect(
        session.result.current.pasteImage({ bytes: [137, 80], mimeType: 'image/png' }, originA),
      ).resolves.toBeNull()
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })
    vi.useRealTimers()

    expect(disk.get(paths[0])).toBe('A0')
    expect(disk.get(paths[1])).toBe('B0')
    expect(mocks.writeImageAsset).not.toHaveBeenCalled()
    expect(session.result.current.tabs.find((tab) => tab.id === tabB.id)?.document.markdown).toBe(
      'B0',
    )
  })

  it('keeps two real Markdown files isolated through interleaved delayed updates and autosaves', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'milo-origin-interleaved-'))
    const paths = [join(directory, 'A.md'), join(directory, 'B.md')]
    writeFileSync(paths[0], 'A0', 'utf8')
    writeFileSync(paths[1], 'B0', 'utf8')
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: readFileSync(requestedPath, 'utf8'),
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    mocks.writeMarkdownFile.mockImplementation(async (document) => {
      writeFileSync(document.path, document.markdown, 'utf8')
      return { ...document }
    })
    const session = renderHook(() => useDocumentSession())
    try {
      await act(async () => {
        await session.result.current.openDocumentAtPath(paths[0])
        await session.result.current.openDocumentAtPath(paths[1])
      })
      const tabA = session.result.current.tabs.find((tab) => tab.document.path === paths[0])!
      const tabB = session.result.current.tabs.find((tab) => tab.document.path === paths[1])!
      const originA = originFor(session, tabA.id)
      const originB = originFor(session, tabB.id)

      vi.useFakeTimers()
      act(() => session.result.current.updateMarkdown(originA, 'A1'))
      act(() => session.result.current.updateMarkdown(originB, 'B1'))
      act(() => session.result.current.updateMarkdown(originA, 'A2'))
      act(() => session.result.current.updateMarkdown(originB, 'B2'))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1100)
      })

      expect(readFileSync(paths[0], 'utf8')).toBe('A2')
      expect(readFileSync(paths[1], 'utf8')).toBe('B2')
    } finally {
      vi.useRealTimers()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('opens a tree file once, then activates its existing tab', async () => {
    const session = renderHook(() => useDocumentSession())

    act(() => session.result.current.createNewDocument())

    await act(async () => {
      await session.result.current.openDocumentAtPath(path)
    })
    const fileTab = session.result.current.tabs.find((tab) => tab.document.path === path)!
    expect(session.result.current.tabs).toHaveLength(2)

    act(() => {
      session.result.current.selectTab(session.result.current.tabs[0].id)
    })
    await act(async () => {
      await session.result.current.openDocumentAtPath(path)
    })

    expect(session.result.current.tabs).toHaveLength(2)
    expect(session.result.current.activeTabId).toBe(fileTab.id)
  })

  it('reuses a dirty native-open tab without reading or replacing unsaved content, and keeps other files independent', async () => {
    const session = renderHook(() => useDocumentSession())
    await act(async () => {
      await session.result.current.openNativeDocumentAtPath(path)
    })
    const originalId = session.result.current.activeTabId!
    act(() =>
      session.result.current.updateMarkdown(
        originFor(session, originalId),
        '# unsaved native-open content',
      ),
    )
    const reads = mocks.recoverAndReadMarkdownFile.mock.calls.length
    await act(async () => {
      await session.result.current.openNativeDocumentAtPath(path)
    })
    expect(session.result.current.activeTabId).toBe(originalId)
    expect(session.result.current.document.markdown).toBe('# unsaved native-open content')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(mocks.recoverAndReadMarkdownFile).toHaveBeenCalledTimes(reads)
    mocks.recoverAndReadMarkdownFile.mockResolvedValueOnce({
      path: '/tmp/second.md',
      markdown: '# second',
      lineEnding: 'lf',
      hasBom: false,
    })
    await act(async () => {
      await session.result.current.openNativeDocumentAtPath('/tmp/second.md')
    })
    expect(session.result.current.tabs).toHaveLength(2)
    expect(
      session.result.current.tabs.find((tab) => tab.id === originalId)!.document.markdown,
    ).toBe('# unsaved native-open content')
    expect(session.result.current.document.markdown).toBe('# second')
  })

  it('defers native opens during a decision and cancels a pending read if close starts before publication', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => {
      session.result.current.createNewDocument()
    })
    act(() =>
      session.result.current.updateMarkdown(
        originFor(session, session.result.current.activeTabId!),
        '# keep this unsaved document',
      ),
    )
    let resolveRead!: (file: {
      path: string
      markdown: string
      lineEnding: 'lf'
      hasBom: boolean
    }) => void
    mocks.recoverAndReadMarkdownFile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRead = resolve
        }),
    )
    let opening!: Promise<boolean | 'deferred'>
    act(() => {
      opening = session.result.current.openNativeDocumentAtPath(path)
    })
    const complete = vi.fn().mockResolvedValue(undefined)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    await act(async () => {
      resolveRead({ path, markdown: '# disk', lineEnding: 'lf', hasBom: false })
      expect(await opening).toBe('deferred')
    })
    expect(session.result.current.tabs).toHaveLength(1)
    expect(session.result.current.document.markdown).toBe('# keep this unsaved document')
    await act(async () => {
      expect(await session.result.current.openNativeDocumentAtPath('/tmp/later.md')).toBe(
        'deferred',
      )
    })
    expect(complete).not.toHaveBeenCalled()
    act(() => session.result.current.cancelCloseTab())
    await act(async () => {
      expect(await session.result.current.openNativeDocumentAtPath(path)).toBe(true)
    })
    expect(session.result.current.tabs).toHaveLength(2)
    expect(session.result.current.tabs[0].document.markdown).toBe('# keep this unsaved document')
  })

  it('opens a saved file into an empty workspace without creating an untitled tab', async () => {
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: '# Readme',
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    const session = renderHook(() => useDocumentSession())

    await act(async () => {
      await session.result.current.openDocumentAtPath('/tmp/README.md')
    })

    expect(session.result.current.tabs).toHaveLength(1)
    expect(session.result.current.document.path).toBe('/tmp/README.md')
    expect(session.result.current.document.title).toBe('README.md')
    expect(session.result.current.tabs.some((tab) => tab.document.path === null)).toBe(false)
  })

  it('publishes the active restored document before blocked background reads and never resurrects closed placeholders', async () => {
    let finish!: (file: {
      path: string
      markdown: string
      lineEnding: 'lf'
      hasBom: boolean
    }) => void
    mocks.recoverAndReadMarkdownFile.mockImplementation((requestedPath: string) =>
      requestedPath === '/tmp/background.md'
        ? new Promise((resolve) => {
            finish = resolve
          })
        : Promise.resolve({
            path: requestedPath,
            markdown: '# Active',
            lineEnding: 'lf',
            hasBom: false,
          }),
    )
    const session = renderHook(() => useDocumentSession())
    let restoring!: Promise<boolean>
    act(() => {
      restoring = session.result.current.restoreStartupSession({
        activeDocumentPath: '/tmp/active.md',
        openDocumentPaths: ['/tmp/background.md', '/tmp/active.md'],
      })
    })
    await waitFor(() => expect(session.result.current.document.markdown).toBe('# Active'))
    expect(finish).toBeUndefined()
    const toVisit = session.result.current.tabs.find(
      (tab) => tab.document.path === '/tmp/background.md',
    )!
    act(() => session.result.current.selectTab(toVisit.id))
    await waitFor(() => expect(finish).toBeTypeOf('function'))
    const background = session.result.current.tabs.find(
      (tab) => tab.document.path === '/tmp/background.md',
    )!
    act(() => session.result.current.requestCloseTab(background.id))
    act(() => session.result.current.createNewDocument())
    const userTab = session.result.current.activeTabId
    await act(async () => {
      finish({
        path: '/tmp/background.md',
        markdown: '# Too late',
        lineEnding: 'lf',
        hasBom: false,
      })
      await restoring
    })
    expect(session.result.current.activeTabId).toBe(userTab)
    expect(session.result.current.tabs.some((tab) => tab.id === background.id)).toBe(false)
  })

  it('restores twenty paths with one content read and no background watchers, reading the latest content on first visit', async () => {
    const paths = Array.from({ length: 20 }, (_, index) => `/test/${index}.md`)
    mocks.readMarkdownFile.mockImplementation(async (path) => ({
      path,
      markdown: fileOnDisk,
      lineEnding: 'lf',
      hasBom: false,
    }))
    const session = renderHook(() => useDocumentSession())
    await act(async () => {
      await session.result.current.restoreStartupSession({
        activeDocumentPath: paths[10],
        openDocumentPaths: paths,
      })
    })
    expect(mocks.readMarkdownFile).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(mocks.watchMarkdownFile).toHaveBeenCalledTimes(1))
    expect(session.result.current.tabs.filter((tab) => tab.activity === 'unloaded')).toHaveLength(
      19,
    )
    fileOnDisk = '# External since startup'
    const next = session.result.current.tabs[0]
    act(() => session.result.current.selectTab(next.id))
    await waitFor(() => expect(session.result.current.document.markdown).toBe(fileOnDisk))
    expect(mocks.readMarkdownFile).toHaveBeenCalledTimes(2)
    expect(session.result.current.document.isDirty).toBe(false)
  })

  it('keeps existing watcher registrations when another tab opens or closes', async () => {
    const session = await openSavedDocument()
    const first = session.result.current.activeTabId!
    mocks.recoverAndReadMarkdownFile.mockResolvedValueOnce({
      path: '/tmp/second.md',
      markdown: '# Second',
      lineEnding: 'lf',
      hasBom: false,
    })
    await act(async () => {
      await session.result.current.openDocumentAtPath('/tmp/second.md')
    })
    await waitFor(() => expect(mocks.watchMarkdownFile).toHaveBeenCalledTimes(2))
    act(() => session.result.current.requestCloseTab(session.result.current.activeTabId!))
    expect(session.result.current.activeTabId).toBe(first)
    expect(mocks.watchMarkdownFile).toHaveBeenCalledTimes(2)
  })

  it('reports missing recent paths without creating an unrelated empty document', async () => {
    const session = renderHook(() => useDocumentSession())
    mocks.recoverAndReadMarkdownFile.mockRejectedValueOnce(new Error('Not found'))
    await act(async () => {
      await expect(session.result.current.openDocumentAtPath('/tmp/deleted.md')).resolves.toBe(
        false,
      )
    })
    expect(session.result.current.tabs).toHaveLength(0)
    expect(session.result.current.openError).toContain('/tmp/deleted.md')
  })

  it('retains an unread restored tab with its path and failure, without saving an empty document', async () => {
    const availablePath = '/tmp/restored.md'
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => {
      if (requestedPath !== availablePath) throw new Error('Not found')
      return {
        path: availablePath,
        markdown: '# Restored',
        lineEnding: 'lf' as const,
        hasBom: false,
      }
    })
    const session = renderHook(() => useDocumentSession())

    await act(async () => {
      await session.result.current.restoreStartupSession({
        activeDocumentPath: availablePath,
        openDocumentPaths: [availablePath, '/tmp/missing.md'],
      })
    })

    expect(session.result.current.tabs).toHaveLength(2)
    const missing = session.result.current.tabs.find(
      (tab) => tab.document.path === '/tmp/missing.md',
    )!
    expect(missing.activity).toBe('unloaded')
    act(() => session.result.current.selectTab(missing.id))
    await waitFor(() => expect(session.result.current.error).toContain('Not found'))
    expect(session.result.current.error).toContain('/tmp/missing.md')
    expect(session.result.current.errorSource).toBe('open')
    expect(session.result.current.activity).toBe('unloaded')
    expect(session.result.current.tabs).toHaveLength(2)
    expect(session.result.current.tabs[0].document.markdown).toBe('# Restored')
    expect(session.result.current.document.persistedMarkdown).toBeNull()
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(false)
    })
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()
    expect(mocks.readMarkdownFile).toHaveBeenCalledTimes(2)
  })

  it('retries a restored read failure on request and preserves other tab state', async () => {
    const session = await openSavedDocument()
    const original = session.result.current.activeTabId!
    act(() => {
      updateActive(session, '# Unsaved original')
    })
    await act(async () => {
      await session.result.current.restoreStartupSession({
        activeDocumentPath: null,
        openDocumentPaths: ['/tmp/retry.md'],
      })
    })
    const lazy = session.result.current.tabs.find((tab) => tab.document.path === '/tmp/retry.md')!
    mocks.recoverAndReadMarkdownFile.mockRejectedValueOnce(new Error('Permission denied'))
    act(() => session.result.current.selectTab(lazy.id))
    await waitFor(() => expect(session.result.current.error).toContain('Permission denied'))
    expect(session.result.current.error).toContain('/tmp/retry.md')
    const reads = mocks.recoverAndReadMarkdownFile.mock.calls.length
    act(() => session.result.current.selectTab(original))
    act(() => session.result.current.selectTab(lazy.id))
    expect(mocks.recoverAndReadMarkdownFile).toHaveBeenCalledTimes(reads)
    mocks.recoverAndReadMarkdownFile.mockResolvedValueOnce({
      path: '/tmp/retry.md',
      markdown: '# Now readable',
      lineEnding: 'lf',
      hasBom: false,
    })
    await act(async () => {
      await session.result.current.retryOpen(lazy.id)
    })
    expect(session.result.current.activity).toBe('idle')
    expect(session.result.current.error).toBeNull()
    expect(session.result.current.document.markdown).toBe('# Now readable')
    expect(session.result.current.tabs.find((tab) => tab.id === original)?.document).toMatchObject({
      markdown: '# Unsaved original',
      isDirty: true,
    })
  })

  it.each(['resolve', 'reject'])(
    'does not resurrect or report an error for a restored retry closed while loading (%s)',
    async (completion) => {
      const session = await openSavedDocument()
      const original = session.result.current.activeTabId!
      await act(async () => {
        await session.result.current.restoreStartupSession({
          activeDocumentPath: null,
          openDocumentPaths: ['/tmp/retry.md'],
        })
      })
      const lazy = session.result.current.tabs.find((tab) => tab.document.path === '/tmp/retry.md')!
      mocks.recoverAndReadMarkdownFile.mockRejectedValueOnce(new Error('Temporary read failure'))
      act(() => session.result.current.selectTab(lazy.id))
      await waitFor(() => expect(session.result.current.error).toContain('Temporary read failure'))
      let finish!: () => void
      mocks.recoverAndReadMarkdownFile.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = () =>
              completion === 'resolve'
                ? resolve({
                    path: '/tmp/retry.md',
                    markdown: '# Late',
                    lineEnding: 'lf',
                    hasBom: false,
                  })
                : reject(new Error('Late failure'))
          }),
      )
      let loading!: Promise<boolean>
      act(() => {
        loading = session.result.current.retryOpen(lazy.id)
      })
      expect(session.result.current.activity).toBe('opening')
      act(() => session.result.current.requestCloseTab(lazy.id))
      await act(async () => {
        finish()
        await loading
      })
      expect(session.result.current.tabs).toHaveLength(1)
      expect(session.result.current.activeTabId).toBe(original)
      expect(session.result.current.error).toBeNull()
      expect(session.result.current.openError).toBeNull()
    },
  )

  it('merges a retried restored alias into its already open canonical tab', async () => {
    const session = await openSavedDocument()
    const original = session.result.current.activeTabId!
    act(() => {
      updateActive(session, '# Keep local edits')
    })
    await act(async () => {
      await session.result.current.restoreStartupSession({
        activeDocumentPath: null,
        openDocumentPaths: ['/tmp/alias.md'],
      })
    })
    const alias = session.result.current.tabs.find((tab) => tab.document.path === '/tmp/alias.md')!
    mocks.recoverAndReadMarkdownFile.mockRejectedValueOnce(new Error('Temporary failure'))
    act(() => session.result.current.selectTab(alias.id))
    await waitFor(() => expect(session.result.current.error).toContain('Temporary failure'))
    await act(async () => {
      expect(await session.result.current.openDocumentAtPath('/tmp/alias.md')).toBe(true)
    })
    expect(session.result.current.tabs).toHaveLength(1)
    expect(session.result.current.activeTabId).toBe(original)
    expect(session.result.current.document.markdown).toBe('# Keep local edits')
  })

  it('restores a launch file with the saved tabs in one session and makes it active', async () => {
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: requestedPath.endsWith('launch.md') ? '# Launch' : '# Restored',
      lineEnding: 'lf' as const,
      hasBom: false,
    }))
    const session = renderHook(() => useDocumentSession())

    await act(async () => {
      await session.result.current.restoreStartupSession(
        {
          activeDocumentPath: '/tmp/restored.md',
          openDocumentPaths: ['/tmp/restored.md'],
        },
        '/tmp/launch.md',
      )
    })

    expect(session.result.current.tabs.map((tab) => tab.document.path)).toEqual([
      '/tmp/restored.md',
      '/tmp/launch.md',
    ])
    expect(session.result.current.document.path).toBe('/tmp/launch.md')
    expect(session.result.current.document.markdown).toBe('# Launch')
  })

  it('keeps an empty workspace empty for an empty startup session', async () => {
    const session = renderHook(() => useDocumentSession())

    await act(async () => {
      await session.result.current.restoreStartupSession({
        activeDocumentPath: null,
        openDocumentPaths: [],
      })
    })

    expect(session.result.current.tabs).toHaveLength(0)
    expect(session.result.current.activeTabId).toBeNull()
    expect(session.result.current.document.path).toBeNull()
  })

  it('writes a pasted image only after a document has a saved path', async () => {
    const unsaved = renderHook(() => useDocumentSession())
    mocks.pickMarkdownSavePath.mockResolvedValue(null)

    act(() => unsaved.result.current.createNewDocument())

    await act(async () => {
      await expect(
        unsaved.result.current.pasteImage(
          { bytes: [137, 80], mimeType: 'image/png' },
          originFor(unsaved, unsaved.result.current.activeTabId!),
        ),
      ).resolves.toBeNull()
    })
    expect(mocks.writeImageAsset).not.toHaveBeenCalled()
    unsaved.unmount()

    const session = await openSavedDocument()
    await act(async () => {
      await expect(
        session.result.current.pasteImage(
          { bytes: [137, 80], mimeType: 'image/png' },
          originFor(session, session.result.current.activeTabId!),
        ),
      ).resolves.toBe('assets/image.png')
    })
    expect(mocks.writeImageAsset).toHaveBeenCalledWith(path, {
      bytes: [137, 80],
      mimeType: 'image/png',
    })
  })

  it('does not let a cancelled Save-and-close approve a newer decision for the same document', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, '```text\n代码输入：中文\n```\n'))
    const id = session.result.current.activeTabId!
    const first = vi.fn().mockResolvedValue(undefined)
    const second = vi.fn().mockResolvedValue(undefined)
    let choose!: (path: string) => void
    mocks.pickMarkdownSavePath.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          choose = resolve
        }),
    )
    act(() => {
      session.result.current.requestCloseAll(first)
    })
    let oldSave!: Promise<void>
    act(() => {
      oldSave = session.result.current.saveAndCloseTab()
    })
    await waitFor(() => expect(choose).toBeTypeOf('function'))
    act(() => {
      session.result.current.cancelCloseTab()
      session.result.current.requestCloseAll(second)
    })
    expect(session.result.current.closingTabId).toBe(id)
    await act(async () => {
      choose('/tmp/confirmed-code.md')
      await oldSave
    })
    expect(fileOnDisk).toBe('```text\n代码输入：中文\n```\n')
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()
    expect(session.result.current.closingTabId).toBe(id)
    await act(async () => {
      await session.result.current.saveAndCloseTab()
    })
    expect(second).toHaveBeenCalledOnce()
    expect(mocks.writeMarkdownFile).toHaveBeenCalledOnce()
  })

  it('keeps a clean document guarded while its Save As panel is unresolved', async () => {
    const session = await openSavedDocument()
    let choose!: (path: string) => void
    mocks.pickMarkdownSavePath.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          choose = resolve
        }),
    )
    let copy!: Promise<boolean>
    act(() => {
      copy = session.result.current.saveAsDocument()
    })
    await waitFor(() => expect(choose).toBeTypeOf('function'))
    const complete = vi.fn().mockResolvedValue(undefined)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    expect(session.result.current.closingTabId).toBe(session.result.current.activeTabId)
    expect(complete).not.toHaveBeenCalled()
    await act(async () => {
      await session.result.current.discardAndCloseTab()
    })
    expect(session.result.current.tabs).toHaveLength(1)
    await act(async () => {
      choose('/tmp/selected-copy.md')
      await copy
    })
    await act(async () => {
      await session.result.current.saveAndCloseTab()
    })
    await waitFor(() => expect(complete).toHaveBeenCalledOnce())
    expect(session.result.current.document.path).toBe('/tmp/selected-copy.md')
    expect(mocks.pickMarkdownSavePath).toHaveBeenCalledOnce()
  })

  it('saves the latest edit to the new destination when Save queues behind a slow Save As', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Copy snapshot'))
    mocks.pickMarkdownSavePath.mockResolvedValueOnce('/tmp/latest-copy.md')
    let release!: () => void
    mocks.writeMarkdownFile.mockImplementationOnce(async (document) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      fileOnDisk = document.markdown
      return document
    })
    let copy!: Promise<boolean>, save!: Promise<boolean>
    act(() => {
      copy = session.result.current.saveAsDocument()
    })
    await waitFor(() => expect(release).toBeTypeOf('function'))
    act(() => {
      updateActive(session, '# Latest copy')
      save = session.result.current.saveDocument()
    })
    await act(async () => {
      release()
      await Promise.all([copy, save])
    })
    expect(mocks.writeMarkdownFile.mock.calls.map(([file]) => file.path)).toEqual([
      '/tmp/latest-copy.md',
      '/tmp/latest-copy.md',
    ])
    expect(fileOnDisk).toBe('# Latest copy')
    expect(session.result.current.document.isDirty).toBe(false)
  })

  it.each([false, true])(
    'waits for confirmed input before native close (Source=%s)',
    async (source) => {
      const session = await openSavedDocument()
      const id = session.result.current.activeTabId!
      if (source)
        await act(async () => {
          await session.result.current.setSourceMode(id, true)
        })
      const origin = originFor(session, id)
      const complete = vi.fn().mockResolvedValue(undefined)
      act(() => {
        session.result.current.updateComposition(origin, { phase: 'composing' })
        expect(session.result.current.requestCloseAll(complete)).toBe(true)
      })
      expect(session.result.current.closePending).toBe(true)
      expect(session.result.current.closingTabId).toBeNull()
      expect(complete).not.toHaveBeenCalled()
      expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
      await act(async () => {
        if (source) session.result.current.updateSource(origin, '# Before中文\n')
        session.result.current.updateComposition(origin, {
          phase: 'settled',
          markdown: '# Before中文\n',
        })
      })
      expect(session.result.current.closingTabId).toBeNull()
      expect(fileOnDisk).toBe('# Before中文\n')
      expect(complete).toHaveBeenCalledOnce()
    },
  )

  it('does not resume a cancelled native quit when its composition later settles', async () => {
    const session = await openSavedDocument()
    const origin = originFor(session, session.result.current.activeTabId!)
    const complete = vi.fn().mockResolvedValue(undefined)
    act(() => {
      session.result.current.updateComposition(origin, { phase: 'composing' })
      session.result.current.requestCloseAll(complete)
      session.result.current.cancelCloseTab()
    })
    await act(async () => {
      session.result.current.updateComposition(origin, {
        phase: 'settled',
        markdown: '# Before中文\n',
      })
    })
    expect(complete).not.toHaveBeenCalled()
    expect(session.result.current.closePending).toBe(false)
    expect(session.result.current.closingTabId).toBeNull()
    expect(session.result.current.document.markdown).toBe('# Before中文\n')
  })

  it('drains named dirty content without presenting a decision that autosave would revoke', async () => {
    const session = await openSavedDocument()
    const complete = vi.fn().mockResolvedValue(undefined)
    await act(async () => {
      updateActive(session, '# Confirmed中文')
      session.result.current.requestCloseAll(complete)
    })
    expect(fileOnDisk).toBe('# Confirmed中文')
    expect(session.result.current.closingTabId).toBeNull()
    expect(complete).toHaveBeenCalledOnce()
  })

  it('keeps a real failed-save decision open until the user chooses, even if another Save succeeds', async () => {
    const session = await openSavedDocument()
    mocks.writeMarkdownFile.mockRejectedValueOnce(new Error('Permission denied (os error 13)'))
    const complete = vi.fn().mockResolvedValue(undefined)
    await act(async () => {
      updateActive(session, '# Retained中文')
      session.result.current.requestCloseAll(complete)
    })
    const id = session.result.current.activeTabId
    expect(session.result.current.closingTabId).toBe(id)
    expect(complete).not.toHaveBeenCalled()
    await act(async () => {
      await session.result.current.saveDocument()
    })
    expect(session.result.current.closingTabId).toBe(id)
    expect(complete).not.toHaveBeenCalled()
    await act(async () => {
      await session.result.current.saveAndCloseTab()
    })
    expect(complete).toHaveBeenCalledOnce()
    expect(fileOnDisk).toBe('# Retained中文')
  })

  it('cancels while the latest close save is in flight without exiting when it finishes', async () => {
    const session = await openSavedDocument()
    let release!: () => void
    mocks.writeMarkdownFile.mockImplementationOnce(async (document) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      fileOnDisk = document.markdown
      return document
    })
    const complete = vi.fn().mockResolvedValue(undefined)
    act(() => {
      updateActive(session, '# Keep open中文')
      session.result.current.requestCloseAll(complete)
    })
    await waitFor(() => expect(release).toBeTypeOf('function'))
    expect(session.result.current.closeWaiting).toBe('saving')
    act(() => session.result.current.cancelCloseTab())
    await act(async () => {
      release()
    })
    expect(fileOnDisk).toBe('# Keep open中文')
    expect(complete).not.toHaveBeenCalled()
    expect(session.result.current.closePending).toBe(false)
    expect(session.result.current.tabs).toHaveLength(1)
  })

  it('waits for a pending save then quits without showing an obsolete dirty prompt', async () => {
    const session = await openSavedDocument()
    let release!: () => void
    mocks.writeMarkdownFile.mockImplementationOnce(async (document) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      fileOnDisk = document.markdown
      return document
    })
    act(() => updateActive(session, '# Confirmed中文'))
    let save!: Promise<boolean>
    act(() => {
      save = session.result.current.saveDocument()
    })
    await waitFor(() => expect(release).toBeTypeOf('function'))
    const complete = vi.fn().mockResolvedValue(undefined)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    expect(session.result.current.closingTabId).toBeNull()
    expect(complete).not.toHaveBeenCalled()
    await act(async () => {
      release()
      await save
    })
    expect(fileOnDisk).toBe('# Confirmed中文')
    expect(session.result.current.closingTabId).toBeNull()
    expect(complete).toHaveBeenCalledOnce()
  })

  it.each(['autosave then Quit', 'manual Save then window close'])(
    'waits for both old and latest stable writes: %s',
    async (scenario) => {
      const session = await openSavedDocument()
      vi.useFakeTimers()
      const releases: (() => void)[] = []
      mocks.writeMarkdownFile.mockImplementation(async (document) => {
        await new Promise<void>((resolve) => {
          releases.push(resolve)
        })
        fileOnDisk = document.markdown
        return document
      })
      act(() => updateActive(session, '# Old stable snapshot'))
      if (scenario.startsWith('auto')) await act(async () => vi.advanceTimersByTimeAsync(1000))
      else
        await act(async () => {
          void session.result.current.saveDocument()
        })
      expect(releases).toHaveLength(1)
      const complete = vi.fn().mockResolvedValue(undefined)
      act(() => {
        expect(session.result.current.requestCloseAll(complete)).toBe(true)
        expect(session.result.current.requestCloseAll(complete)).toBe(false)
        updateActive(session, '# Newest stable snapshot')
      })
      // The native close now waits for the in-flight write before deciding
      // whether the newer content still needs a dirty-document prompt.
      expect(session.result.current.closingTabId).toBeNull()
      expect(complete).not.toHaveBeenCalled()
      await act(async () => {
        releases[0]()
      })
      expect(session.result.current.closingTabId).toBeNull()
      expect(session.result.current.closeWaiting).toBe('saving')
      await act(async () => undefined)
      expect(releases).toHaveLength(2)
      expect(fileOnDisk).toBe('# Old stable snapshot')
      expect(session.result.current.document.isDirty).toBe(true)
      expect(complete).not.toHaveBeenCalled()
      await act(async () => {
        releases[1]()
      })
      expect(fileOnDisk).toBe('# Newest stable snapshot')
      expect(session.result.current.document.isDirty).toBe(false)
      expect(complete).toHaveBeenCalledOnce()
    },
  )

  it('keeps a failed slow write guarded, then cancellation permits continued editing and Save', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Retained after failure'))
    let fail!: (error: Error) => void
    mocks.writeMarkdownFile.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject
        }),
    )
    let save!: Promise<boolean>
    act(() => {
      save = session.result.current.saveDocument()
    })
    await waitFor(() => expect(fail).toBeTypeOf('function'))
    const complete = vi.fn().mockResolvedValue(undefined)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    await act(async () => {
      fail(new Error('controlled disk failure'))
      await save
    })
    expect(complete).not.toHaveBeenCalled()
    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.saveError).toContain('controlled disk failure')
    act(() => {
      session.result.current.cancelCloseTab()
      updateActive(session, '# Continued after cancellation')
    })
    expect(session.result.current.closingTabId).toBeNull()
    expect(session.result.current.closePending).toBe(false)
    await act(async () => {
      await session.result.current.saveDocument()
    })
    expect(fileOnDisk).toBe('# Continued after cancellation')
    expect(session.result.current.saveError).toBeNull()
  })
  it('saves protected syntax only from Source, preserves Front Matter and refuses unsafe mode conversion', async () => {
    fileOnDisk = '---\nname: original\n---\n\n<div>raw HTML</div>\n'
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    expect(session.result.current.document.protectionReason).toContain('raw HTML')
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(false)
      expect(await session.result.current.setSourceMode(id, true)).toBe(true)
    })
    const source = '---\nname: edited\n---\n\n<div>中文 HTML</div>\n'
    act(() =>
      session.result.current.updateSource(
        {
          tabId: session.result.current.activeTabId!,
          documentId: session.result.current.document.id,
          path: session.result.current.document.path,
        },
        source,
      ),
    )
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(true)
    })
    expect(fileOnDisk).toBe(source)
    await act(async () => {
      expect(await session.result.current.setSourceMode(id, false)).toBe(false)
    })
    expect(session.result.current.document.sourceMode).toBe(true)
    expect(session.result.current.document.isDirty).toBe(false)
    act(() =>
      session.result.current.updateSource(
        {
          tabId: session.result.current.activeTabId!,
          documentId: session.result.current.document.id,
          path: session.result.current.document.path,
        },
        '# Supported\n',
      ),
    )
    await act(async () => {
      expect(await session.result.current.setSourceMode(id, false)).toBe(true)
    })
    expect(session.result.current.document.protectionReason).toBeNull()
    expect(session.result.current.document.markdown).toBe('# Supported\n')
  })

  it('keeps unchanged mode switches clean and ignores an obsolete visual-editor callback while Source owns the file', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    const version = session.result.current.document.editorVersion
    await act(async () => {
      expect(await session.result.current.setSourceMode(id, true)).toBe(true)
    })
    act(() =>
      session.result.current.updateMarkdown(
        {
          tabId: session.result.current.activeTabId!,
          documentId: session.result.current.document.id,
          path: session.result.current.document.path,
        },
        'stale hidden view',
      ),
    )
    expect(session.result.current.document.markdown).toBe('# Before\n')
    await act(async () => {
      expect(await session.result.current.setSourceMode(id, false)).toBe(true)
    })
    expect(session.result.current.document.editorVersion).toBe(version)
    expect(session.result.current.document.isDirty).toBe(false)
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })

  it('retries a denied watcher independently of save feedback', async () => {
    mocks.watchMarkdownFile.mockRejectedValueOnce(new Error('watch denied'))
    const session = renderHook(() => useDocumentSession())
    await act(async () => {
      await session.result.current.openDocumentAtPath(path)
    })
    await waitFor(() => expect(session.result.current.watchState).toBe('unavailable'))
    await act(async () => {
      await session.result.current.retryWatch(session.result.current.activeTabId!)
    })
    await waitFor(() => expect(session.result.current.watchState).toBe('active'))
    expect(session.result.current.watchError).toBeNull()
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
  })
  it('preserves visual history after Source edits are reverted to the exact entry text', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    const version = session.result.current.document.editorVersion
    await act(async () => {
      await session.result.current.setSourceMode(id, true)
    })
    act(() => session.result.current.updateSource(originFor(session, id), '# Changed\n'))
    act(() => session.result.current.updateSource(originFor(session, id), '# Before\n'))
    await act(async () => {
      expect(await session.result.current.setSourceMode(id, false)).toBe(true)
    })
    expect(session.result.current.document.editorVersion).toBe(version)
    expect(session.result.current.document.isDirty).toBe(false)
  })
  it('keeps a read-only recovery checkpoint when actual Source changes start a new visual history', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    const version = session.result.current.document.editorVersion
    await act(async () => {
      await session.result.current.setSourceMode(id, true)
    })
    act(() => session.result.current.updateSource(originFor(session, id), '# Changed\n'))
    await act(async () => {
      expect(await session.result.current.setSourceMode(id, false)).toBe(true)
    })
    expect(session.result.current.document.editorVersion).toBe(version + 1)
    expect(session.result.current.document.sourceHistoryCheckpoint).toBe('# Before\n')
    expect(session.result.current.document.markdown).toBe('# Changed\n')
  })
  it('keeps a Source edit made while safety inspection is returning and rejects the obsolete mode switch', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    await act(async () => {
      await session.result.current.setSourceMode(id, true)
    })
    const safety = await import('../editor/markdown/documentSafety')
    const inspect = safety.inspectMarkdownDocument
    const spy = vi.spyOn(safety, 'inspectMarkdownDocument').mockImplementationOnce((text) => {
      const result = inspect(text)
      session.result.current.updateSource(originFor(session, id), '# Newer source')
      return result
    })
    try {
      await act(async () => {
        expect(await session.result.current.setSourceMode(id, false)).toBe(false)
      })
      expect(session.result.current.document.sourceMode).toBe(true)
      expect(session.result.current.document.markdown).toBe('# Newer source')
      expect(session.result.current.document.isDirty).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps local input made during external-change inspection and offers a conflict', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    const safety = await import('../editor/markdown/documentSafety')
    const inspect = safety.inspectMarkdownDocument
    const spy = vi.spyOn(safety, 'inspectMarkdownDocument').mockImplementationOnce((text) => {
      const result = inspect(text)
      session.result.current.updateMarkdown(originFor(session, id), '# Local input')
      return result
    })
    try {
      fileOnDisk = '# Changed outside'
      act(() => notifyChange?.())
      await waitFor(() => expect(session.result.current.externalChange).toBe('pending'))
      expect(session.result.current.document.markdown).toBe('# Local input')
      act(() =>
        session.result.current.updateMarkdown(originFor(session, id), '# Continued local input'),
      )
      expect(session.result.current.externalChange).toBe('pending')
      expect(session.result.current.document.isDirty).toBe(true)
      expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('reuses the canonical file when restored session paths are aliases', async () => {
    const session = renderHook(() => useDocumentSession())
    await act(async () => {
      await session.result.current.restoreStartupSession({
        activeDocumentPath: '/tmp/alias.md',
        openDocumentPaths: [path, '/tmp/alias.md'],
      })
    })
    expect(session.result.current.tabs).toHaveLength(1)
    expect(session.result.current.document.path).toBe(path)
  })

  it('keeps the canonical Save As identity when reopening through a different entry point', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId
    const canonical = '/private/tmp/copied.md'
    mocks.pickMarkdownSavePath.mockResolvedValueOnce('/tmp/copied.md')
    mocks.writeMarkdownFile.mockImplementationOnce(async (document) => ({
      ...document,
      path: canonical,
    }))
    await act(async () => {
      expect(await session.result.current.saveAsDocument()).toBe(true)
    })
    expect(session.result.current.document.path).toBe(canonical)
    mocks.readMarkdownFile.mockResolvedValueOnce({
      path: canonical,
      markdown: '# Before\n',
      lineEnding: 'lf',
      hasBom: false,
    })
    await act(async () => {
      await session.result.current.openDocumentAtPath('/tmp/copied.md')
      await session.result.current.openDocumentAtPath(canonical)
    })
    expect(session.result.current.tabs).toHaveLength(1)
    expect(session.result.current.activeTabId).toBe(id)
    await waitFor(() =>
      expect(mocks.watchMarkdownFile).toHaveBeenCalledWith(canonical, expect.any(Function)),
    )
  })
  it('does not postpone one document autosave when another tab is edited', async () => {
    mocks.readMarkdownFile.mockImplementation(async (requestedPath) => ({
      path: requestedPath,
      markdown: '# Before\n',
      lineEnding: 'lf',
      hasBom: false,
    }))
    const session = await openSavedDocument()
    const first = session.result.current.activeTabId!
    await act(async () => {
      await session.result.current.openDocumentAtPath('/tmp/second.md')
    })
    vi.useFakeTimers()
    act(() => session.result.current.updateMarkdown(originFor(session, first), '# First edit'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800)
    })
    act(() => updateActive(session, '# Second edit'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(mocks.writeMarkdownFile.mock.calls.map(([file]) => file.path)).toEqual([path])
    expect(session.result.current.tabs.find((tab) => tab.id === first)?.document.isDirty).toBe(
      false,
    )
  })
  it.each(['macOS', 'Windows'])(
    'binds %s Save As replacement to B before confirmation and preserves A',
    async (platform) => {
      mocks.usesMacOSSafeSaveV2.mockReturnValue(platform === 'macOS')
      mocks.usesWindowsSaveGuard.mockReturnValue(platform === 'Windows')
      const session = await openSavedDocument()
      act(() => updateActive(session, '# Local A'))
      const destination = '/tmp/目标 中文 空格 #%25.MARKDOWN'
      const disk = { path: destination, markdown: '# Disk B\r\n', hasBom: true, lineEnding: 'crlf' }
      mocks.pickMarkdownSavePath.mockResolvedValueOnce(destination)
      mocks.inspectMarkdownSaveTarget.mockResolvedValue({ path: destination, expectedDisk: disk })
      const sequence: string[] = []
      mocks.confirmMarkdownReplacement.mockImplementationOnce(async (path) => {
        expect(path).toBe(destination)
        expect(mocks.inspectMarkdownSaveTarget).toHaveBeenCalledOnce()
        sequence.push('confirm B')
        return true
      })
      const writer = platform === 'macOS' ? mocks.writeMarkdownFileSafely : mocks.writeMarkdownFile
      writer.mockImplementationOnce(async (document, expected) => {
        sequence.push('write B')
        expect(expected).toEqual(disk)
        expect(expected.markdown).not.toBe('# Before\n')
        return document
      })
      await act(async () => expect(await session.result.current.saveAsDocument()).toBe(true))
      expect(sequence).toEqual(['confirm B', 'write B'])
      expect(fileOnDisk).toBe('# Before\n')
      expect(session.result.current.document).toMatchObject({
        path: destination,
        persistedMarkdown: '# Local A',
        persistedDiskMarkdown: '# Local A',
        isDirty: false,
      })
      expect(session.result.current.saveFeedback).toBe('saved')
    },
  )

  it('does not treat B changed during confirmation as newly authorized content', async () => {
    mocks.usesMacOSSafeSaveV2.mockReturnValue(true)
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Local A'))
    const destination = '/tmp/B.md'
    const disk = { path: destination, markdown: '# B before', hasBom: false, lineEnding: 'lf' }
    mocks.pickMarkdownSavePath.mockResolvedValueOnce(destination)
    mocks.inspectMarkdownSaveTarget
      .mockResolvedValueOnce({ path: destination, expectedDisk: disk })
      .mockResolvedValueOnce({
        path: destination,
        expectedDisk: { ...disk, markdown: '# B external' },
      })
    await act(async () => expect(await session.result.current.saveAsDocument()).toBe(false))
    expect(mocks.confirmMarkdownReplacement).toHaveBeenCalledWith(destination)
    expect(mocks.writeMarkdownFileSafely).not.toHaveBeenCalled()
    expect(session.result.current.document).toMatchObject({
      path,
      markdown: '# Local A',
      isDirty: true,
    })
    expect(session.result.current.saveError).toContain('changed after confirmation')
    expect(session.result.current.externalChange).toBeNull() // Not an A-file conflict.
    expect(fileOnDisk).toBe('# Before\n')
  })

  it('keeps source, recovery copy and target untouched when replacement confirmation is cancelled', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, '# Draft'))
    const before = { ...session.result.current.document }
    mocks.pickMarkdownSavePath.mockResolvedValueOnce('/tmp/B.md')
    mocks.inspectMarkdownSaveTarget.mockResolvedValue({
      path: '/tmp/B.md',
      expectedDisk: {
        path: '/tmp/B.md',
        markdown: '# B',
        hasBom: false,
        lineEnding: 'lf',
      },
    })
    mocks.confirmMarkdownReplacement.mockResolvedValueOnce(false)
    await act(async () => expect(await session.result.current.saveAsDocument()).toBe(false))
    expect(session.result.current.document).toEqual(before)
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    expect(draftMocks.queueDraft).not.toHaveBeenCalledWith(before.recoveryId, null)
  })

  it.each(['Windows', 'macOS'])(
    'keeps same-named files distinct after two cancelled replacements across %s sessions',
    async (platform) => {
      const windows = platform === 'Windows'
      mocks.usesMacOSSafeSaveV2.mockReturnValue(!windows)
      mocks.usesWindowsSaveGuard.mockReturnValue(windows)
      const writer = windows ? mocks.writeMarkdownFile : mocks.writeMarkdownFileSafely
      const [a, b, nextA, nextB] = ['first/A', 'first/B', 'second/A', 'second/B'].map((name) =>
        windows
          ? '\\\\?\\C:\\合成\\' + name.replace('/', '\\') + '.md'
          : '/tmp/合成/' + name + '.md',
      )
      const files = new Map([
        [a, 'first A'],
        [b, 'first B'],
        [nextA, 'second A'],
        [nextB, 'second B'],
      ])
      const read = (path: string) => ({
        path,
        markdown: files.get(path)!,
        hasBom: false,
        lineEnding: 'lf',
      })
      mocks.readMarkdownFile.mockImplementation(async (path) => read(path))
      mocks.inspectMarkdownSaveTarget.mockImplementation(async (path) => ({
        path,
        expectedDisk: read(path),
      }))
      mocks.confirmMarkdownReplacement.mockResolvedValue(false)
      writer.mockImplementation(async (file) => {
        files.set(file.path, file.markdown)
        return file
      })
      const first = renderHook(() => useDocumentSession())
      await act(async () => first.result.current.openNativeDocumentAtPath(a))
      mocks.pickMarkdownSavePath.mockResolvedValueOnce(b)
      await act(async () => expect(await first.result.current.saveAsDocument()).toBe(false))
      const startup = {
        activeDocumentPath: first.result.current.document.path,
        openDocumentPaths: first.result.current.tabs.map((tab) => tab.document.path!),
      }
      expect(startup).toEqual({ activeDocumentPath: a, openDocumentPaths: [a] })
      const quit = vi.fn(async () => undefined)
      await act(async () => {
        first.result.current.requestCloseAll(quit)
      })
      expect(quit).toHaveBeenCalledOnce()
      first.unmount()
      const second = renderHook(() => useDocumentSession())
      await act(async () => second.result.current.restoreStartupSession(startup))
      expect(second.result.current.document).toMatchObject({ path: a, markdown: 'first A' })
      await act(async () => second.result.current.openNativeDocumentAtPath(nextA))
      mocks.pickMarkdownSavePath.mockResolvedValueOnce(nextB)
      await act(async () => expect(await second.result.current.saveAsDocument()).toBe(false))
      expect(mocks.confirmMarkdownReplacement.mock.calls).toEqual([[b], [nextB]])
      expect(writer).not.toHaveBeenCalled()
      expect(second.result.current.document).toMatchObject({ path: nextA, markdown: 'second A' })
      vi.useFakeTimers()
      act(() => updateActive(second, 'second A AUTO-1B'))
      act(() => second.result.current.selectTab(second.result.current.tabs[0].id))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(writer).toHaveBeenCalledOnce()
      expect(writer.mock.calls[0][0].path).toBe(nextA)
      expect([...files.values()]).toEqual(['first A', 'first B', 'second A AUTO-1B', 'second B'])
    },
  )

  it('preserves a failed dirty revision across unchanged watcher reads, unlock and tab changes', async () => {
    mocks.usesWindowsSaveGuard.mockReturnValue(true)
    const session = await openSavedDocument()
    const dirtyId = session.result.current.activeTabId!
    const watchB = notifyChange!
    const local = fileOnDisk + 'DIRTY-2'
    const failure = 'Could not replace Markdown file safely: Access denied (os error 5)'
    mocks.writeMarkdownFile.mockRejectedValueOnce(new Error(failure))
    vi.useFakeTimers()
    act(() => updateActive(session, local))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    const before = session.result.current.document
    expect(before).toMatchObject({ path, markdown: local, isDirty: true })
    expect(session.result.current.saveError).toBe(failure)
    // Writes would now succeed. Deliver the unchanged disk version, including
    // a second read completing after the active tab has changed.
    await act(async () => {
      watchB()
    })
    expect(session.result.current.document).toEqual(before)
    const other = '/tmp/other.md'
    mocks.recoverAndReadMarkdownFile.mockResolvedValueOnce({
      path: other,
      markdown: 'other',
      hasBom: false,
      lineEnding: 'lf',
    })
    await act(async () => session.result.current.openNativeDocumentAtPath(other))
    await act(async () => {
      watchB()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    mocks.pickMarkdownSavePath.mockResolvedValueOnce(path)
    mocks.inspectMarkdownSaveTarget.mockResolvedValueOnce({
      path,
      expectedDisk: await mocks.readMarkdownFile(path),
    })
    await act(async () => expect(await session.result.current.saveAsDocument()).toBe(false))
    expect(session.result.current.saveError).toContain('another tab')
    expect(mocks.confirmMarkdownReplacement).not.toHaveBeenCalled()
    act(() => session.result.current.selectTab(dirtyId))
    expect(session.result.current.document).toEqual(before)
    expect(session.result.current.saveError).toBe(failure)
    expect(session.result.current.externalChange).toBeNull()
    expect(mocks.writeMarkdownFile).toHaveBeenCalledOnce()
    expect(fileOnDisk).toBe('# Before\n')
  })

  it('refuses Save As into another open dirty tab, including a canonical path alias', async () => {
    const session = await openSavedDocument()
    const first = session.result.current.activeTabId!
    mocks.recoverAndReadMarkdownFile.mockResolvedValueOnce({
      path: '/tmp/B.md',
      markdown: '# B',
      hasBom: false,
      lineEnding: 'lf',
    })
    await act(async () => session.result.current.openDocumentAtPath('/tmp/B.md'))
    act(() => updateActive(session, '# B unsaved'))
    const second = session.result.current.activeTabId!
    act(() => session.result.current.selectTab(first))
    act(() => updateActive(session, '# A unsaved'))
    mocks.pickMarkdownSavePath.mockResolvedValueOnce('/alias/B.md')
    mocks.inspectMarkdownSaveTarget.mockResolvedValueOnce({
      path: '/tmp/B.md',
      expectedDisk: { path: '/tmp/B.md', markdown: '# B', hasBom: false, lineEnding: 'lf' },
    })
    await act(async () => expect(await session.result.current.saveAsDocument()).toBe(false))
    expect(mocks.confirmMarkdownReplacement).not.toHaveBeenCalled()
    expect(mocks.writeMarkdownFile).not.toHaveBeenCalled()
    expect(session.result.current.tabs.find((tab) => tab.id === second)?.document).toMatchObject({
      markdown: '# B unsaved',
      isDirty: true,
    })
    expect(session.result.current.saveError).toContain('another tab')
  })

  it('leaves the save-and-close decision open when its selected target changes', async () => {
    const session = renderHook(() => useDocumentSession())
    act(() => session.result.current.createNewDocument())
    act(() => updateActive(session, '# Keep this draft'))
    const complete = vi.fn(async () => undefined)
    act(() => {
      session.result.current.requestCloseAll(complete)
    })
    mocks.pickMarkdownSavePath.mockResolvedValueOnce('/tmp/B.md')
    const disk = { path: '/tmp/B.md', markdown: '# before', hasBom: false, lineEnding: 'lf' }
    mocks.inspectMarkdownSaveTarget
      .mockResolvedValueOnce({ path: disk.path, expectedDisk: disk })
      .mockResolvedValueOnce({ path: disk.path, expectedDisk: { ...disk, hasBom: true } })
    await act(async () => session.result.current.saveAndCloseTab())
    expect(complete).not.toHaveBeenCalled()
    expect(session.result.current.closingTabId).not.toBeNull()
    expect(session.result.current.document.markdown).toBe('# Keep this draft')
    act(() => session.result.current.cancelCloseTab())
    act(() => updateActive(session, '# Can still edit'))
    expect(session.result.current.document.markdown).toBe('# Can still edit')
  })

  it('defers retained native opens until the Save As picker finishes, without reloading dirty tabs', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Local pending picker'))
    let cancelPicker!: (path: null) => void
    mocks.pickMarkdownSavePath.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          cancelPicker = resolve
        }),
    )
    let saving!: Promise<boolean>
    act(() => {
      saving = session.result.current.saveAsDocument()
    })
    await waitFor(() => expect(cancelPicker).toBeTypeOf('function'))
    expect(session.result.current.saveTargetPending).toBe(true)
    const reads = mocks.recoverAndReadMarkdownFile.mock.calls.length
    await act(async () =>
      expect(await session.result.current.openNativeDocumentAtPath(path)).toBe('deferred'),
    )
    expect(mocks.recoverAndReadMarkdownFile).toHaveBeenCalledTimes(reads)
    await act(async () => {
      cancelPicker(null)
      await saving
    })
    expect(session.result.current.saveTargetPending).toBe(false)
    await act(async () =>
      expect(await session.result.current.openNativeDocumentAtPath(path)).toBe(true),
    )
    expect(session.result.current.document.markdown).toBe('# Local pending picker')
    expect(mocks.recoverAndReadMarkdownFile).toHaveBeenCalledTimes(reads)
  })

  it('resumes autosave after explicitly reloading an external version following a save failure', async () => {
    const session = await openSavedDocument()
    act(() => updateActive(session, '# Unsaved local'))
    mocks.writeMarkdownFile.mockRejectedValueOnce(new Error('Read-only target'))
    await act(async () => expect(await session.result.current.saveDocument()).toBe(false))
    expect(session.result.current.saveError).toBe('Read-only target')
    fileOnDisk = '# Successfully written externally\n'
    await act(async () => notifyChange?.())
    expect(session.result.current.externalChange).toBe('pending')
    await act(async () => session.result.current.reloadExternalChange())
    expect(session.result.current.document.markdown).toBe(fileOnDisk)
    expect(session.result.current.saveError).toBeNull()
    vi.useFakeTimers()
    act(() => updateActive(session, '# New edit after explicit reload'))
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(fileOnDisk).toBe('# New edit after explicit reload')
    expect(session.result.current.document.isDirty).toBe(false)
  })

  it('keeps a Front Matter-only Source edit dirty when an older save completes', async () => {
    const session = await openSavedDocument()
    const id = session.result.current.activeTabId!
    await act(async () => {
      await session.result.current.setSourceMode(id, true)
    })
    const origin = originFor(session, id)
    act(() => session.result.current.updateSource(origin, '---\ntitle: first\n---\n\n# Body\n'))
    let release!: () => void
    mocks.writeMarkdownFile.mockImplementationOnce(async (document) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      fileOnDisk = document.markdown
      return document
    })
    let saving!: Promise<boolean>
    act(() => {
      saving = session.result.current.saveDocument()
    })
    await waitFor(() => expect(release).toBeTypeOf('function'))
    act(() => session.result.current.updateSource(origin, '---\ntitle: newer\n---\n\n# Body\n'))
    await act(async () => {
      release()
      await saving
    })
    expect(fileOnDisk).toContain('title: first')
    expect(session.result.current.document.frontMatter).toContain('title: newer')
    expect(session.result.current.document.isDirty).toBe(true)
    expect(session.result.current.saveFeedback).toBe('pending')
    await act(async () => {
      expect(await session.result.current.saveDocument()).toBe(true)
    })
    expect(fileOnDisk).toContain('title: newer')
    expect(session.result.current.document.isDirty).toBe(false)
  })
})
