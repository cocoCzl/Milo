import { afterEach, expect, it, vi } from 'vitest'
const library = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn<(id: string, source: string, container?: HTMLElement) => Promise<{ svg: string }>>(
    async (id, source) => ({ svg: `<svg id="${id}">${source}</svg>` }),
  ),
}))
vi.mock('mermaid', () => ({ default: library }))
import { createMermaidPreview, renderMermaid } from './mermaidPreview'
afterEach(() => {
  document.body.replaceChildren()
  vi.clearAllMocks()
})
it('measures in a connected viewport container and removes it after success or failure', async () => {
  let measuring: HTMLElement | undefined
  library.render.mockImplementationOnce(async (id, _source, container) => {
    measuring = container
    expect(container?.isConnected).toBe(true)
    expect(container?.style.position).toBe('fixed')
    expect(container?.style.top).toBe('0px')
    expect(container?.style.visibility).toBe('hidden')
    return { svg: `<svg id="${id}"></svg>` }
  })
  await renderMermaid('flowchart LR; A[Start]-->B[End]', 'light')
  expect(measuring?.isConnected).toBe(false)
  library.render.mockImplementationOnce(async (_id, _source, container) => {
    measuring = container
    expect(container?.isConnected).toBe(true)
    throw new Error('layout failed')
  })
  await expect(renderMermaid('bad layout', 'light')).rejects.toThrow('layout failed')
  expect(measuring?.isConnected).toBe(false)
})
it('coalesces each owner, skips invalid requests, preserves serialized themes/IDs and keeps exports independent', async () => {
  const owner = {}
  const old = renderMermaid('old', 'light', { owner, isCurrent: () => false })
  const latest = renderMermaid('latest', 'dark', { owner, isCurrent: () => true })
  const obsolete = renderMermaid('obsolete', 'warm', { owner: {}, isCurrent: () => false })
  const exported = renderMermaid('export', 'light')
  expect(await old).toBeNull()
  expect(await obsolete).toBeNull()
  expect(await latest).toContain('latest')
  expect(await exported).toContain('export')
  expect(library.render.mock.calls.map((call) => call[1])).toEqual(['latest', 'export'])
  expect(library.initialize.mock.calls.map(([config]) => config.theme)).toEqual(['dark', 'default'])
  expect(new Set(library.render.mock.calls.map(([id]) => id)).size).toBe(2)
})
it.each(['edit', 'content', 'theme', 'destroy'])(
  'retires queued preview on %s without blocking exports',
  async (mode) => {
    const shell = document.createElement('div')
    shell.className = 'app-shell'
    const editor = document.createElement('div'),
      card = document.createElement('div')
    shell.append(editor)
    editor.append(card)
    document.body.append(shell)
    let state = { source: 'old', language: 'mermaid', read: true }
    const preview = createMermaidPreview(card, editor, () => state)
    if (mode === 'edit') state = { ...state, read: false }
    if (mode === 'content') state = { ...state, source: 'new' }
    if (mode === 'theme') shell.dataset.theme = 'dark'
    if (mode === 'destroy') preview.destroy()
    else preview.update()
    await renderMermaid('export', 'light')
    if (mode === 'theme')
      expect(library.initialize.mock.calls.map(([config]) => config.theme)).toEqual([
        'dark',
        'default',
      ])
    else expect(library.render.mock.calls.map((call) => call[1])).not.toContain('old')
    expect(card.querySelector('[role=status]')).toBeNull()
    preview.destroy()
  },
)
it('finishes a running render serially, ignores its retired result, and recovers after an error', async () => {
  let complete!: (value: { svg: string }) => void
  library.render.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  let current = true
  const running = renderMermaid('running', 'dark', { owner: {}, isCurrent: () => current })
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
  current = false
  const exported = renderMermaid('after', 'light')
  expect(library.render).toHaveBeenCalledTimes(1)
  complete({ svg: '<svg>running finished</svg>' })
  expect(await running).toContain('running finished') // Running work is not interrupted.
  expect(await exported).toContain('after')
  library.render.mockRejectedValueOnce(new Error('invalid diagram'))
  await expect(renderMermaid('bad', 'light')).rejects.toThrow('invalid diagram')
  expect(await renderMermaid('recovered', 'light')).toContain('recovered')
})

it('cancels only the signalled export queue slot and never interrupts library execution', async () => {
  let complete!: (value: { svg: string }) => void
  library.render.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  const running = renderMermaid('running blocker', 'light')
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
  const controller = new AbortController()
  const cancelled = renderMermaid('queued cancelled export', 'dark', { signal: controller.signal })
  const rejection = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort()
  await rejection
  const next = renderMermaid('unrelated export', 'warm')
  complete({ svg: '<svg>blocker</svg>' })
  await running
  expect(await next).toContain('unrelated export')
  expect(library.render.mock.calls.map(([, source]) => source)).toEqual([
    'running blocker',
    'unrelated export',
  ])
})
