import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MilkdownEditor } from './MilkdownEditor'
import { MAX_HIGHLIGHT_CODE_UNITS } from './miloPrism'
import { setDOMTextSelection } from './editorTestFixtures'

afterEach(cleanup)
it('bounds huge-block decorations while retaining language, text, content DOM and undo', async () => {
  const code = 'const value = 1;\n'.repeat(Math.ceil(MAX_HIGHLIGHT_CODE_UNITS / 16) + 1)
  const published = vi.fn()
  let flush: (() => boolean) | null = null
  const { container } = render(
    <MilkdownEditor
      initialMarkdown={'```ts\n' + code + '```\n'}
      onMarkdownChange={published}
      onRegisterFlush={(value) => {
        flush = value
      }}
    />,
  )
  await waitFor(() =>
    expect(container.querySelector('.milkdown-editor')).toHaveAttribute('aria-busy', 'false'),
  )
  const pre = container.querySelector('pre')!
  const content = pre
  expect(content.textContent).toBe(code.trimEnd())
  expect(container.querySelectorAll('.token')).toHaveLength(0)
  setDOMTextSelection(content.firstChild as Text, 0, 0)
  content.firstChild!.textContent = 'X' + content.firstChild!.textContent
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
  await waitFor(() => {
    expect(flush?.()).toBe(true)
    expect(published).toHaveBeenCalled()
  })
  expect(published.mock.calls.at(-1)?.[0]).toContain('```ts\nXconst')
  expect(container.querySelector('pre')).toBe(pre)
  expect(container.querySelector('pre')).toBe(content)
})

it('continues highlighting ordinary code blocks', async () => {
  const { container } = render(<MilkdownEditor initialMarkdown={'```ts\nconst value = 1\n```'} />)
  await waitFor(() => expect(container.querySelector('.token.keyword')).toHaveTextContent('const'))
})
