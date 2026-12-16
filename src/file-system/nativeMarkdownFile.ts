import { measureRuntimeAsync } from '../diagnostics/openProfile'
import { invoke } from '@tauri-apps/api/core'
import { confirm, open, save } from '@tauri-apps/plugin-dialog'
import { validateSaveDialogPath } from './saveDialogPath'

export type LineEnding = 'lf' | 'crlf'

export type MarkdownFile = {
  path: string
  markdown: string
  hasBom: boolean
  lineEnding: LineEnding
}

export type MarkdownSaveTarget = { path: string; expectedDisk: MarkdownFile | null }

// Inspection never recovers/writes the target: cancelling must leave B intact.
export function inspectMarkdownSaveTarget(path: string): Promise<MarkdownSaveTarget> {
  return invoke('inspect_markdown_save_target', { path })
}

export function confirmMarkdownReplacement(path: string): Promise<boolean> {
  const chinese = document.querySelector('main[lang]')?.getAttribute('lang') === 'zh-CN'
  return confirm(
    chinese
      ? `替换以下文件的当前磁盘版本？\n\n${path}\n\n确认期间文件发生变化时将停止保存。`
      : `Replace the current disk version of this file?\n\n${path}\n\nChanges made while confirming will stop this save.`,
    {
      title: chinese ? '确认替换文件' : 'Confirm file replacement',
      kind: 'warning',
      okLabel: chinese ? '替换此版本' : 'Replace this version',
      cancelLabel: chinese ? '取消' : 'Cancel',
    },
  )
}

export type MarkdownTreeNode = {
  path: string
  name: string
  isDirectory: boolean
  children: MarkdownTreeNode[]
  nextOffset?: number | null
  snapshotId?: string | null
  directoryVersion?: string | null
}

export type PastedImage = {
  bytes: number[] | Uint8Array
  mimeType: string
}

export type ImageAsset = {
  path: string
  relativePath: string
}

export const macOSSafeSaveV2 = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform)

export function usesMacOSSafeSaveV2(): boolean {
  return macOSSafeSaveV2
}

export function usesWindowsSaveGuard(): boolean {
  return typeof navigator !== 'undefined' && /Win/i.test(navigator.platform)
}

const markdownFilter = [{ name: 'Markdown', extensions: ['md', 'markdown'] }]

export async function pickMarkdownFile(): Promise<string | null> {
  const selection = await open({
    filters: markdownFilter,
    multiple: false,
  })
  return typeof selection === 'string' ? selection : null
}

export async function pickMarkdownSavePath(defaultPath: string): Promise<string | null> {
  const selection = await save({
    defaultPath,
    filters: markdownFilter,
  })

  return validateSaveDialogPath(selection, ['md', 'markdown'])
}

export async function readMarkdownFile(path: string): Promise<MarkdownFile> {
  return invoke<MarkdownFile>('read_markdown_document', { path })
}

export async function recoverAndReadMarkdownFile(
  path: string,
  safeSaveEnabled = usesMacOSSafeSaveV2(),
): Promise<MarkdownFile> {
  if (safeSaveEnabled) {
    try {
      await invoke('recover_markdown_document_safe_v2', { path })
    } catch (reason) {
      const detail = String(reason)
      const classified = /^SAFE_SAVE_RECOVERY_BLOCKED\[([^\]]+)\]:\s*([\s\S]*)$/.exec(detail)
      if (classified) {
        throw new Error(
          'Milo detected an unfinished file recovery state.\n' +
            'To avoid overwriting data, the file was not opened or modified.\n' +
            `Recovery category: ${classified[1]}.\n` +
            `Details: ${classified[2]}`,
        )
      }
      throw reason
    }
  }
  return readMarkdownFile(path)
}

export async function writeMarkdownFile(
  document: MarkdownFile,
  expectedDisk: MarkdownFile | null = null,
  createNew = false,
): Promise<MarkdownFile> {
  const request =
    usesWindowsSaveGuard() && expectedDisk
      ? {
          ...document,
          expectedDisk: { markdown: expectedDisk.markdown, hasBom: expectedDisk.hasBom },
        }
      : document
  return measureRuntimeAsync('save-ipc', () =>
    invoke<MarkdownFile>('write_markdown_document', {
      request: createNew ? { ...request, createNew: true } : request,
    }),
  )
}

export async function writeMarkdownFileSafely(
  document: MarkdownFile,
  expectedDisk: MarkdownFile | null,
): Promise<MarkdownFile> {
  return measureRuntimeAsync('safe-save-ipc', () =>
    invoke<MarkdownFile>('write_markdown_document_safe_v2', {
      request: {
        ...document,
        expectedMarkdown: expectedDisk?.markdown ?? null,
        expectedLineEnding: expectedDisk?.lineEnding ?? null,
        expectedHasBom: expectedDisk?.hasBom ?? null,
      },
    }),
  )
}

export async function pickMarkdownFolder(): Promise<string | null> {
  const selection = await open({ directory: true, multiple: false })
  return typeof selection === 'string' ? selection : null
}

export async function browseMarkdownFolder(
  path: string,
  showExcluded = false,
  offset = 0,
  snapshotId?: string | null,
): Promise<MarkdownTreeNode> {
  return invoke<MarkdownTreeNode>('browse_markdown_folder', {
    path,
    excludedNames: showExcluded ? [] : null,
    offset,
    snapshotId: snapshotId ?? null,
  })
}

export async function validateMarkdownDirectory(path: string, version: string): Promise<boolean> {
  return invoke<boolean>('validate_markdown_directory', { path, version })
}

export async function writeImageAsset(
  documentPath: string,
  image: PastedImage,
): Promise<ImageAsset> {
  // ASCII JSON header retains Unicode paths without a number[] JSON payload.
  const pathHeader = JSON.stringify(documentPath).replace(
    /[\u007f-\uffff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
  return invoke<ImageAsset>('write_image_asset_binary', new Uint8Array(image.bytes), {
    headers: { 'x-milo-document': pathHeader, 'x-milo-mime': image.mimeType },
  })
}

export function ensureMarkdownExtension(path: string): string {
  return /\.(md|markdown)$/i.test(path) ? path : `${path}.md`
}
