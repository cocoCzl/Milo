import { invoke, isTauri } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import type { ConfirmExportLinkLoss, DocumentSnapshot } from './documentExport'
export async function exportSnapshot(
  input: DocumentSnapshot,
  format: 'html' | 'pdf',
  confirmLinkLoss?: ConfirmExportLinkLoss,
) {
  const snapshot = { ...input }
  if (!isTauri()) throw new Error('File export and printing require the desktop application.')
  const { exportDocumentHTML, ExportCancelled } = await import('./documentExport')
  let html: string
  try {
    html = await exportDocumentHTML(snapshot, confirmLinkLoss)
  } catch (error) {
    if (error instanceof ExportCancelled) return
    throw error
  }
  if (format === 'pdf') {
    await invoke('print_document_export', {
      html,
    })
    return
  }
  const selected = await save({
    defaultPath: snapshot.title.replace(/\.(md|markdown)$/i, '') + '.html',
    filters: [{ name: 'HTML', extensions: ['html'] }],
  })
  if (!selected) return
  const path = /\.html$/i.test(selected) ? selected : selected + '.html'
  await invoke('write_document_export', { path, html })
}
