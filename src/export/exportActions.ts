import { invoke, isTauri } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { validateSaveDialogPath } from '../file-system/saveDialogPath'
import type { ConfirmExportLinkLoss, DocumentSnapshot } from './documentExport'
import {
  awaitExport,
  checkExportCancelled,
  ExportCancelled,
  exportCheckpoint,
  type ExportOptions,
} from './exportTask'

export async function exportSnapshot(
  input: DocumentSnapshot,
  format: 'html' | 'pdf',
  confirmLinkLoss?: ConfirmExportLinkLoss,
  options: ExportOptions = {},
): Promise<'cancelled' | 'written' | 'print'> {
  const snapshot = { ...input }
  const { signal } = options
  if (!isTauri()) throw new Error('File export and printing require the desktop application.')
  try {
    checkExportCancelled(signal)
    const { exportDocumentHTML } = await awaitExport(import('./documentExport'), signal)
    const html = await exportDocumentHTML(snapshot, confirmLinkLoss, options)
    checkExportCancelled(signal)
    options.onProgress?.({ stage: 'output', cancellable: true, destination: format })
    await exportCheckpoint(signal)
    if (format === 'pdf') {
      // This is the commit boundary: cancellation now belongs to the system
      // print window. Never report app cancellation after handing it off.
      checkExportCancelled(signal)
      options.onProgress?.({ stage: 'output', cancellable: false, destination: format })
      checkExportCancelled(signal)
      await invoke('print_document_export', { html })
      return 'print'
    }
    const selected = await awaitExport(
      save({
        defaultPath: snapshot.title.replace(/\.(md|markdown)$/i, '') + '.html',
        filters: [{ name: 'HTML', extensions: ['html'] }],
      }),
      signal,
    )
    checkExportCancelled(signal)
    if (!selected) return 'cancelled'
    const path = validateSaveDialogPath(selected, ['html'])!
    options.onProgress?.({ stage: 'output', cancellable: false, destination: format })
    // No await between the final cancellation check and the write invocation.
    checkExportCancelled(signal)
    await invoke('write_document_export', { path, html })
    return 'written'
  } catch (error) {
    if (error instanceof ExportCancelled) return 'cancelled'
    throw error
  }
}
