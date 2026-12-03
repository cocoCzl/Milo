import { invoke, isTauri } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import type { DocumentSnapshot } from './documentExport'
export async function exportSnapshot(snapshot: DocumentSnapshot, format: 'html' | 'pdf') {
  if (!isTauri()) throw new Error('File export and printing require the desktop application.')
  const { exportDocumentHTML } = await import('./documentExport')
  const html = await exportDocumentHTML(snapshot)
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
