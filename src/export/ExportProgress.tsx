import type { InterfaceCopy } from '../app/interfaceCopy'
import type { ExportProgress as Progress } from './exportTask'

export function ExportProgress({
  progress,
  copy,
  onCancel,
}: {
  progress: Progress
  copy: InterfaceCopy
  onCancel: () => void
}) {
  const destination = progress.destination ?? 'html'
  const output = {
    html: copy.exportWriting,
    pdf: copy.exportPrinting,
    pdfFile: copy.exportPDFWriting,
  }
  const boundary = {
    html: copy.exportWriteBoundary,
    pdf: copy.exportPrintBoundary,
    pdfFile: copy.exportPDFBoundary,
  }
  const labels = {
    check: copy.exportCheck,
    diagrams: copy.exportDiagrams,
    images: copy.exportImages,
    output: progress.cancellable ? copy.exportOutput : output[destination],
  }
  return (
    <aside className="export-progress" aria-label={copy.exportProgress}>
      <span role="status" aria-live="polite">
        {labels[progress.stage]}
        {progress.total !== undefined ? ` · ${progress.completed ?? 0}/${progress.total}` : ''}
      </span>
      {progress.cancellable ? (
        <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={onCancel}>
          {copy.exportCancel}
        </button>
      ) : (
        <small>{boundary[destination]}</small>
      )}
    </aside>
  )
}
