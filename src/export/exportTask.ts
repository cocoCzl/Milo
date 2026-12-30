// 'pdf' is the existing system print flow. Only Windows also has direct output.
export type ExportDestination = 'html' | 'pdf' | 'pdfFile'
export type ExportProgress = {
  stage: 'check' | 'diagrams' | 'images' | 'output'
  completed?: number
  total?: number
  cancellable: boolean
  destination?: ExportDestination
}
export type ExportOptions = {
  locale?: 'en' | 'zh-CN'
  signal?: AbortSignal
  onProgress?: (progress: ExportProgress) => void
  // May lower the limit for callers/tests, never raise the backend's 48 MiB cap.
  maxBytes?: number
}
export class ExportCancelled extends Error {}
export function checkExportCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new ExportCancelled()
}
// A pending IPC/decode/library call cannot always be interrupted. Detach its
// consumer on abort, handle any late rejection, and never apply its late result.
export function awaitExport<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) {
    void promise.catch(() => undefined)
    return Promise.reject(new ExportCancelled())
  }
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const abort = () => reject(new ExportCancelled())
    signal.addEventListener('abort', abort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        if (signal.aborted) reject(new ExportCancelled())
        else resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', abort)
        reject(signal.aborted ? new ExportCancelled() : error)
      },
    )
  })
}
export async function exportCheckpoint(signal?: AbortSignal) {
  checkExportCancelled(signal)
  // Give progress and cancellation a task boundary; rAF can stall in WebViews.
  await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  checkExportCancelled(signal)
}
