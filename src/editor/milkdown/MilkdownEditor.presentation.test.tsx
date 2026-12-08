import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MilkdownEditor } from './MilkdownEditor'
import { renderMermaid } from './mermaidPreview'

const library = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async (id: string, source: string) => ({
    svg: `<svg id="${id}" viewBox="0 0 100 50"><text>current: ${source}</text></svg>`,
  })),
}))
vi.mock('mermaid', () => ({ default: library }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it.each(['success', 'error'])(
  'previews only active Read, retires running %s on Source/background, and resumes without rebuilding',
  async (outcome) => {
    let complete!: (result: { svg: string }) => void
    let fail!: (error: Error) => void
    library.render.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          complete = resolve
          fail = reject
        }),
    )
    const onMarkdownChange = vi.fn()
    const props = { initialMarkdown: '```mermaid\nflowchart LR; A-->B\n```', onMarkdownChange }
    const ui = render(<MilkdownEditor {...props} />)
    await waitFor(() =>
      expect(ui.container.querySelector('.milkdown-editor')).toHaveAttribute('aria-busy', 'false'),
    )
    const editor = ui.container.querySelector('.ProseMirror')
    const code = ui.container.querySelector('pre')
    expect(library.render).not.toHaveBeenCalled()

    // DocumentPanel keeps Source's visual editor read-only and inactive.
    ui.rerender(<MilkdownEditor {...props} active={false} presentationMode="read" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(editor).toHaveAttribute('aria-readonly', 'true')
    expect(library.render).not.toHaveBeenCalled()
    ui.rerender(<MilkdownEditor {...props} presentationMode="read" />)
    await waitFor(() => expect(complete).toBeTypeOf('function'))
    ui.rerender(<MilkdownEditor {...props} active={false} presentationMode="read" />)
    await act(async () => {
      if (outcome === 'success') complete({ svg: '<svg>retired</svg>' })
      else fail(new Error('retired error'))
      await Promise.resolve()
    })
    expect(ui.container.querySelector('iframe')).toBeNull()
    expect(ui.container.querySelector('[role=status]')).toBeNull()

    ui.rerender(<MilkdownEditor {...props} presentationMode="read" />)
    await waitFor(() => expect(ui.container.querySelector('iframe')?.srcdoc).toContain('current'))
    expect(library.render).toHaveBeenCalledTimes(2)
    expect(ui.container.querySelector('.ProseMirror')).toBe(editor)
    expect(ui.container.querySelector('pre')).toBe(code)
    expect(onMarkdownChange).not.toHaveBeenCalled()
  },
)

it('cancels a queued preview on deactivation while leaving queued exports intact', async () => {
  let complete!: (result: { svg: string }) => void
  library.render.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  const blockingExport = renderMermaid('blocking export', 'light')
  await waitFor(() => expect(complete).toBeTypeOf('function'))
  const props = {
    initialMarkdown: '```mermaid\nqueued preview\n```',
    presentationMode: 'read' as const,
  }
  const ui = render(<MilkdownEditor {...props} />)
  await waitFor(() =>
    expect(ui.container.querySelector('.milkdown-editor')).toHaveAttribute('aria-busy', 'false'),
  )
  expect(ui.container.querySelector('.mermaid-preview')).toHaveTextContent('Mermaid…')
  ui.rerender(<MilkdownEditor {...props} active={false} />)
  const queuedExport = renderMermaid('queued export', 'dark')
  await act(async () => {
    complete({ svg: '<svg>export</svg>' })
    await blockingExport
    expect(await queuedExport).toContain('queued export')
  })
  expect(library.render.mock.calls.map(([, source]) => source)).toEqual([
    'blocking export',
    'queued export',
  ])
  expect(ui.container.querySelector('iframe')).toBeNull()
  expect(ui.container.querySelector('[role=status]')).toBeNull()
})

it('removes BlockHandle presentation subscriptions while inactive/Read and restores them on activation', async () => {
  const observing = new Set<Element>()
  class Observer {
    observe(element: Element) {
      observing.add(element)
    }
    disconnect() {
      observing.clear()
    }
  }
  vi.stubGlobal('ResizeObserver', Observer)
  const overlay = document.body.appendChild(document.createElement('aside'))
  const stage = document.body.appendChild(document.createElement('section'))
  stage.className = 'document-stage'
  const addStage = vi.spyOn(stage, 'addEventListener')
  const removeStage = vi.spyOn(stage, 'removeEventListener')
  const addWindow = vi.spyOn(window, 'addEventListener')
  const removeWindow = vi.spyOn(window, 'removeEventListener')
  const props = { initialMarkdown: 'Keep model and history', contextualOverlayMount: overlay }
  const ui = render(<MilkdownEditor {...props} />, { container: stage })
  try {
    await waitFor(() => expect(observing.has(stage)).toBe(true))
    const editor = stage.querySelector('.ProseMirror')
    const scroll = addStage.mock.calls.find(
      ([type, , options]) => type === 'scroll' && (options as AddEventListenerOptions)?.capture,
    )!
    const resize = addWindow.mock.calls.find(([type]) => type === 'resize')!
    expect(scroll).toBeDefined()
    expect(resize).toBeDefined()
    ui.rerender(<MilkdownEditor {...props} active={false} />)
    expect(removeStage).toHaveBeenCalledWith('scroll', scroll[1], { capture: true })
    expect(removeWindow).toHaveBeenCalledWith('resize', resize[1])
    expect(observing.size).toBe(0)
    expect(overlay.querySelector('.block-handle')).toBeNull()
    ui.rerender(<MilkdownEditor {...props} />)
    await waitFor(() => expect(observing.has(stage)).toBe(true))
    expect(stage.querySelector('.ProseMirror')).toBe(editor)
    ui.rerender(<MilkdownEditor {...props} presentationMode="read" />)
    expect(observing.size).toBe(0)
    expect(overlay.querySelector('.block-handle')).toBeNull()
  } finally {
    ui.unmount()
    overlay.remove()
    stage.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
