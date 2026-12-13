// Serialized library access: Mermaid owns global config/IDs. Exports have no
// preview owner and are never cancelled by a preview's lifecycle.
export const mermaidPreviewChangeEvent = 'milo:mermaid-preview-change'

type PreviewRequest = { owner: object; isCurrent: () => boolean }
type Task = {
  source: string
  theme: string
  preview?: PreviewRequest
  signal?: AbortSignal
  cleanup?: () => void
  resolve: (svg: string | null) => void
  reject: (error: unknown) => void
}
const pending: Task[] = []
const owners = new Map<object, Task>()
let running = false
let serial = 0
function cancelPreview(owner: object) {
  const task = owners.get(owner)
  if (!task) return // Already running: only the eventual result can be ignored.
  owners.delete(owner)
  pending.splice(pending.indexOf(task), 1)
  task.resolve(null)
}
async function drain() {
  try {
    let task: Task | undefined
    while ((task = pending.shift())) {
      const current = task
      if (current.preview) owners.delete(current.preview.owner)
      const valid = () =>
        !current.signal?.aborted && (!current.preview || current.preview.isCurrent())
      try {
        if (!valid()) {
          current.resolve(null)
          continue
        }
        const { default: mermaid } = await import('mermaid')
        if (!valid()) {
          current.resolve(null)
          continue
        }
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          maxTextSize: 50_000,
          maxEdges: 500,
          htmlLabels: false,
          theme:
            current.theme === 'dark' ? 'dark' : current.theme === 'warm' ? 'neutral' : 'default',
          flowchart: { htmlLabels: false },
          secure: [
            'securityLevel',
            'startOnLoad',
            'maxTextSize',
            'maxEdges',
            'htmlLabels',
            'suppressErrorRendering',
          ],
        })
        // Mermaid otherwise appends its measuring SVG after the full-height
        // app, outside body's clipped viewport. Keep measurement connected
        // within the viewport; do not resize the returned diagram or preview.
        const container = document.createElement('div')
        Object.assign(container.style, {
          position: 'fixed',
          top: '0',
          left: '0',
          right: '0',
          visibility: 'hidden',
          pointerEvents: 'none',
        })
        document.body.append(container)
        try {
          const { svg } = await mermaid.render(
            `milo-diagram-${++serial}`,
            current.source,
            container,
          )
          current.resolve(svg)
        } finally {
          container.remove()
        }
      } catch (error) {
        current.reject(error)
      } finally {
        current.cleanup?.()
      }
    }
  } finally {
    running = false
  }
}
export function renderMermaid(source: string, theme: string): Promise<string>
export function renderMermaid(
  source: string,
  theme: string,
  options: { signal?: AbortSignal },
): Promise<string>
export function renderMermaid(
  source: string,
  theme: string,
  preview: PreviewRequest,
): Promise<string | null>
export function renderMermaid(
  source: string,
  theme: string,
  request?: PreviewRequest | { signal?: AbortSignal },
): Promise<string | null> {
  const preview = request && 'owner' in request ? request : undefined
  const signal = request && 'signal' in request ? request.signal : undefined
  if (signal?.aborted) return Promise.reject(new DOMException('Export cancelled', 'AbortError'))
  if (source.length > 50_000)
    return Promise.reject(new Error('Mermaid source exceeds 50,000 characters.'))
  if (/%%\s*\{/.test(source) || /^\s*---/.test(source))
    return Promise.reject(new Error('Mermaid configuration directives are disabled.'))
  return new Promise((resolve, reject) => {
    const old = preview && owners.get(preview.owner)
    if (old) {
      // One pending slot per code block. Resolve the superseded caller without
      // rejection, then replace its payload in place rather than growing a queue.
      old.resolve(null)
      Object.assign(old, { source, theme, preview, resolve, reject })
    } else {
      const task: Task = { source, theme, preview, signal, resolve, reject }
      if (signal) {
        const abort = () => {
          const index = pending.indexOf(task)
          if (index >= 0) pending.splice(index, 1)
          task.cleanup?.()
          reject(new DOMException('Export cancelled', 'AbortError'))
        }
        task.cleanup = () => signal.removeEventListener('abort', abort)
        signal.addEventListener('abort', abort, { once: true })
      }
      pending.push(task)
      if (preview) owners.set(preview.owner, task)
    }
    if (!running) {
      running = true
      queueMicrotask(() => {
        void drain()
      })
    }
  })
}

export function createMermaidPreview(
  card: HTMLElement,
  editor: HTMLElement,
  content: () => { source: string; language: string; read: boolean },
  renderer: (
    source: string,
    theme: string,
    preview: PreviewRequest,
  ) => Promise<string | null> = renderMermaid,
) {
  const preview = document.createElement('div')
  preview.className = 'mermaid-preview'
  preview.contentEditable = 'false'
  preview.hidden = true
  card.append(preview)
  let generation = 0,
    key = '',
    destroyed = false
  const shell = editor.closest('.app-shell')
  const update = () => {
    const state = content()
    if (!state.read || state.language.toLowerCase() !== 'mermaid') {
      if (key) {
        generation++
        key = ''
      }
      cancelPreview(preview)
      preview.hidden = true
      delete card.dataset.mermaid
      return
    }
    const theme = shell?.getAttribute('data-theme') ?? 'light'
    const next = theme + '\0' + state.source
    preview.hidden = false
    if (key === next) return
    key = next
    const token = ++generation
    preview.textContent = 'Mermaid…'
    delete card.dataset.mermaid
    const source = state.source
    const isCurrent = () => {
      if (destroyed || token !== generation) return false
      const live = content()
      return (
        live.read &&
        live.language.toLowerCase() === 'mermaid' &&
        live.source === source &&
        (shell?.getAttribute('data-theme') ?? 'light') === theme
      )
    }
    void renderer(source, theme, { owner: preview, isCurrent }).then(
      (svg) => {
        if (svg === null || !isCurrent()) return
        const frame = document.createElement('iframe')
        frame.title = 'Mermaid'
        frame.setAttribute('sandbox', '')
        frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>body{margin:0;background:transparent}svg{max-width:100%;height:auto;display:block;margin:auto}</style>${svg}`
        const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
        const box = parsed.getAttribute('viewBox')?.split(/\s+/).map(Number)
        if (box?.length === 4 && box[2] > 0 && box[3] > 0)
          frame.style.aspectRatio = `${box[2]} / ${box[3]}`
        preview.replaceChildren(frame)
        card.dataset.mermaid = 'ready'
      },
      (error) => {
        if (!isCurrent()) return
        const message = document.createElement('p')
        message.setAttribute('role', 'status')
        message.textContent = `Mermaid: ${String(error)}`
        preview.replaceChildren(message) // Source remains visible on any error.
      },
    )
  }
  const observer = new MutationObserver(update)
  // Eligibility is separate from editability: Source keeps a read-only visual
  // editor mounted, and a background Read tab is read-only too. Retire work
  // synchronously when eligibility changes, before the queue's next microtask.
  editor.addEventListener(mermaidPreviewChangeEvent, update)
  if (shell) observer.observe(shell, { attributes: true, attributeFilter: ['data-theme'] })
  update()
  return {
    update,
    destroy: () => {
      destroyed = true
      generation++
      cancelPreview(preview)
      editor.removeEventListener(mermaidPreviewChangeEvent, update)
      observer.disconnect()
      preview.remove()
    },
  }
}
