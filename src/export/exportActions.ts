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
  type ExportDestination,
} from './exportTask'

export async function exportSnapshot(
  input: DocumentSnapshot,
  format: ExportDestination,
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
    if (format !== 'html') {
      // The native picker or print dialog now owns cancellation. Never report
      // app cancellation after handing the snapshot over to the native side.
      checkExportCancelled(signal)
      options.onProgress?.({ stage: 'output', cancellable: false, destination: format })
      checkExportCancelled(signal)
      if (format === 'pdfFile') {
        const written = await invoke<boolean>('export_document_pdf', {
          html,
          filename: snapshot.title.replace(/\.(md|markdown)$/i, '') + '.pdf',
          chinese: options.locale === 'zh-CN',
        })
        return written ? 'written' : 'cancelled'
      }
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
