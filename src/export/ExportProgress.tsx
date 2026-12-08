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
  const labels = {
    check: copy.exportCheck,
    diagrams: copy.exportDiagrams,
    images: copy.exportImages,
    output: progress.cancellable
      ? copy.exportOutput
      : progress.destination === 'pdf'
        ? copy.exportPrinting
        : copy.exportWriting,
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
        <small>
          {progress.destination === 'pdf' ? copy.exportPrintBoundary : copy.exportWriteBoundary}
        </small>
      )}
    </aside>
  )
}
