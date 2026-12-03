import { expect, it, vi } from 'vitest'
import { createMermaidPreview, renderMermaid } from './mermaidPreview'
it('does not load/render in Edit and ignores retired content and destroyed async results', async () => {
  const card = document.createElement('section'),
    editor = document.createElement('div')
  editor.append(card)
  let state = { source: 'A', language: 'mermaid', read: false }
  const completions: Array<(svg: string) => void> = []
  const render = vi.fn(() => new Promise<string>((resolve) => completions.push(resolve)))
  const controller = createMermaidPreview(card, editor, () => state, render)
  expect(render).not.toHaveBeenCalled()
  state = { ...state, read: true }
  controller.update()
  controller.update()
  expect(render).toHaveBeenCalledTimes(1)
  state = { ...state, source: 'B' }
  controller.update()
  completions[0]('<svg>A</svg>')
  await Promise.resolve()
  expect(card.querySelector('iframe')).toBeNull()
  completions[1]('<svg>B</svg>')
  await Promise.resolve()
  expect(card.querySelector('iframe')?.srcdoc).toContain('B')
  expect(card.querySelector('iframe')?.getAttribute('sandbox')).toBe('')
  state = { ...state, source: 'C' }
  controller.update()
  controller.destroy()
  completions[2]('<svg>C</svg>')
  await Promise.resolve()
  expect(card.querySelector('iframe')).toBeNull()
})
it('rejects document-controlled config directives and excessive source before loading Mermaid', async () => {
  await expect(
    renderMermaid('%%{init: {"securityLevel":"loose"}}%%\ngraph TD;A-->B', 'light'),
  ).rejects.toThrow('disabled')
  await expect(renderMermaid('x'.repeat(50001), 'light')).rejects.toThrow('50,000')
})
