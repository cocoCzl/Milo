import type { DocumentTab } from '../hooks/documentSessionModel'
import type { InterfaceCopy } from './interfaceCopy'
import { fileName, parentPath } from '../file-system/filePath'
export { fileName }

export function displayDocumentTitle(
  tab: Pick<DocumentTab, 'document'>,
  copy: InterfaceCopy,
): string {
  return tab.document.path ? tab.document.title : copy.untitled
}

export function statusTone(tab: DocumentTab): 'saved' | 'dirty' | 'error' {
  if (
    tab.saveError ||
    tab.error ||
    tab.externalChange ||
    (tab.document.protectionReason && !tab.document.sourceMode)
  )
    return 'error'
  if (tab.document.isDirty || tab.activity === 'saving' || tab.activity === 'opening')
    return 'dirty'
  return 'saved'
}

export function documentStatus(tab: DocumentTab, copy: InterfaceCopy): string {
  if (tab.externalChange) return copy.externalChange
  if (tab.document.protectionReason && !tab.document.sourceMode) return copy.protectedDocument
  if (tab.saveError) return copy.saveFailed
  if (tab.error) return copy.operationFailed
  if (tab.activity === 'opening') return `${copy.openDocument}…`
  if (tab.activity === 'saving') return `${copy.saving}…`
  if (tab.document.isDirty) return copy.unsavedStatus
  return tab.document.path ? copy.saved : copy.notSaved
}

// Keep the literal filename in accessible labels, tooltips and file operations.
export function documentName(filename: string) {
  return filename.replace(/\.(?:md|markdown)$/i, '') || filename
}

// Disambiguate the visible titles once per strip, including files that differ
// only by extension. Avoid scanning all tabs again for every individual button.
export function tabLabels(tabs: DocumentTab[], copy: InterfaceCopy) {
  const seen = new Set<string>()
  const shared = new Set<string>()
  const labels = tabs.map((tab) => {
    const title = displayDocumentTitle(tab, copy)
    const name = documentName(title)
    if (seen.has(name)) shared.add(name)
    seen.add(name)
    return { tab, title, name, folder: '' }
  })
  for (const label of labels) {
    const path = label.tab.document.path
    if (path && shared.has(label.name)) {
      label.name = label.title
      label.folder = fileName(parentPath(path) ?? path)
    }
  }
  return labels
}
