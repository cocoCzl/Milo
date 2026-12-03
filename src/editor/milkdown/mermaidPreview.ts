// Serialized library access: Mermaid owns global config/IDs. Ordinary documents
// and editable code blocks never import the diagram library.
let queue = Promise.resolve()
let serial = 0
export async function renderMermaid(source: string, theme: string) {
  if (source.length > 50_000) throw new Error('Mermaid source exceeds 50,000 characters.')
  if (/%%\s*\{/.test(source) || /^\s*---/.test(source))
    throw new Error('Mermaid configuration directives are disabled.')
  const result = queue.then(async () => {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      maxTextSize: 50_000,
      maxEdges: 500,
      htmlLabels: false,
      theme: theme === 'dark' ? 'dark' : theme === 'warm' ? 'neutral' : 'default',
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
    const { svg } = await mermaid.render(`milo-diagram-${++serial}`, source)
    return svg
  })
  queue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

export function createMermaidPreview(
  card: HTMLElement,
  editor: HTMLElement,
  content: () => { source: string; language: string; read: boolean },
  renderer = renderMermaid,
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
    void renderer(state.source, theme).then(
      (svg) => {
        if (destroyed || token !== generation) return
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
        if (destroyed || token !== generation) return
        const message = document.createElement('p')
        message.setAttribute('role', 'status')
        message.textContent = `Mermaid: ${String(error)}`
        preview.replaceChildren(message) // Source remains visible on any error.
      },
    )
  }
  const observer = new MutationObserver(update)
  observer.observe(editor, { attributes: true, attributeFilter: ['aria-readonly'] })
  if (shell) observer.observe(shell, { attributes: true, attributeFilter: ['data-theme'] })
  update()
  return {
    update,
    destroy: () => {
      destroyed = true
      generation++
      observer.disconnect()
      preview.remove()
    },
  }
}
