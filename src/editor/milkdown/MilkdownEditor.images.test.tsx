import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { NodeSelection, TextSelection } from '@milkdown/prose/state'

import { MilkdownEditor } from './MilkdownEditor'

import {
  proseMirrorDocJSON,
  setDOMTextSelection,
  localImageNodeViewTestHarness,
  imageSelectionTestView,
} from './editorTestFixtures'

afterEach(cleanup)

describe('MilkdownEditor images', () => {
  it.each(['read', 'inactive', 'path', 'unmount', 'source', 'return-edit', 'caret'])(
    'cancels a late image paste after %s',
    async (change) => {
      let finish!: (path: string) => void
      const onPasteImage = vi.fn(
        () =>
          new Promise<string>((resolve) => {
            finish = resolve
          }),
      )
      const props = { initialMarkdown: 'Original', documentPath: '/test/original.md', onPasteImage }
      const view = render(<MilkdownEditor {...props} />)
      await waitFor(() =>
        expect(view.container.querySelector('.milkdown-editor')).toHaveAttribute(
          'aria-busy',
          'false',
        ),
      )
      const editor = view.container.querySelector<HTMLElement>('.ProseMirror')!
      const before = proseMirrorDocJSON(editor)
      fireEvent.paste(editor, {
        clipboardData: {
          files: [{ type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) }],
          getData: () => '',
        },
      })
      await waitFor(() => expect(onPasteImage).toHaveBeenCalledOnce())
      if (change === 'read') view.rerender(<MilkdownEditor {...props} presentationMode="read" />)
      if (change === 'inactive') view.rerender(<MilkdownEditor {...props} active={false} />)
      if (change === 'path')
        view.rerender(<MilkdownEditor {...props} documentPath="/other/copied.md" />)
      if (change === 'source')
        view.rerender(<MilkdownEditor {...props} presentationMode="source" active={false} />)
      if (change === 'return-edit') {
        view.rerender(<MilkdownEditor {...props} presentationMode="read" />)
        view.rerender(<MilkdownEditor {...props} />)
      }
      if (change === 'caret') {
        const text = editor.querySelector('p')!.firstChild as Text
        setDOMTextSelection(text, 4, 4)
        fireEvent.mouseUp(editor)
        setDOMTextSelection(text, 0, 0)
        fireEvent.mouseUp(editor)
      }
      if (change === 'unmount') view.unmount()
      await act(async () => {
        finish('assets/image.png')
      })
      if (change === 'unmount') expect(editor.isConnected).toBe(false)
      else expect(proseMirrorDocJSON(editor)).toEqual(before)
    },
  )

  it('inserts an accepted paste at the original selection and ignores a late blob read after navigation', async () => {
    const onPasteImage = vi.fn(async () => 'assets/image.png')
    const props = { initialMarkdown: 'Original', documentPath: '/test/original.md', onPasteImage }
    const view = render(<MilkdownEditor {...props} />)
    await waitFor(() =>
      expect(view.container.querySelector('.milkdown-editor')).toHaveAttribute(
        'aria-busy',
        'false',
      ),
    )
    const editor = view.container.querySelector<HTMLElement>('.ProseMirror')!
    fireEvent.paste(editor, {
      clipboardData: {
        files: [{ type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) }],
        getData: () => '',
      },
    })
    await waitFor(() => expect(editor.querySelector('.local-image-view')).toBeInTheDocument())
    expect(editor.textContent).toContain('Original')
    let finish!: (value: ArrayBuffer) => void
    fireEvent.paste(editor, {
      clipboardData: {
        files: [
          {
            type: 'image/png',
            arrayBuffer: () =>
              new Promise<ArrayBuffer>((resolve) => {
                finish = resolve
              }),
          },
        ],
        getData: () => '',
      },
    })
    view.rerender(<MilkdownEditor {...props} documentPath="/test/other.md" />)
    await act(async () => {
      finish(new ArrayBuffer(1))
    })
    expect(onPasteImage).toHaveBeenCalledOnce()
  })

  it('allows the first save initiated by an unsaved paste at the unchanged selection', async () => {
    let finish!: (path: string) => void
    const onPasteImage = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve
        }),
    )
    const props = { initialMarkdown: 'Original', onPasteImage }
    const view = render(<MilkdownEditor {...props} documentPath={null} />)
    await waitFor(() =>
      expect(view.container.querySelector('.milkdown-editor')).toHaveAttribute(
        'aria-busy',
        'false',
      ),
    )
    const editor = view.container.querySelector<HTMLElement>('.ProseMirror')!
    fireEvent.paste(editor, {
      clipboardData: {
        files: [{ type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) }],
        getData: () => '',
      },
    })
    await waitFor(() => expect(onPasteImage).toHaveBeenCalledOnce())
    view.rerender(<MilkdownEditor {...props} documentPath="/test/first-save.md" />)
    await act(async () => {
      finish('assets/image.png')
    })
    expect(editor.querySelector('.local-image-view')).toBeInTheDocument()
  })

  it('releases local image requests and runtime handlers when its view is destroyed', () => {
    const { view } = localImageNodeViewTestHarness('diagram.png')
    const root = view.dom as HTMLElement
    const image = root.querySelector('img')!
    view.destroy?.()
    expect(image.onload).toBeNull()
    expect(image.onerror).toBeNull()
    expect(image.hasAttribute('src')).toBe(false)
    expect(root.childElementCount).toBe(0)
  })
  it('releases remote image requests and its load control on destruction without reloading', () => {
    const created: HTMLImageElement[] = []
    const create = document.createElement.bind(document)
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const element = create(tag)
      if (tag === 'img') created.push(element as HTMLImageElement)
      return element
    }) as typeof document.createElement)
    try {
      const { view } = localImageNodeViewTestHarness('https://images.example.test/a.png')
      const button = (view.dom as HTMLElement).querySelector('button')!
      fireEvent.click(button)
      const image = created.at(-1)!
      view.destroy?.()
      expect(image.onload).toBeNull()
      expect(image.onerror).toBeNull()
      expect(image.hasAttribute('src')).toBe(false)
      button.disabled = false
      fireEvent.click(button)
      expect(created).toHaveLength(1)
    } finally {
      spy.mockRestore()
    }
  })
  it('keeps remote images unloaded until the author explicitly requests one', async () => {
    const { container, getByRole } = render(
      <MilkdownEditor initialMarkdown="![A remote illustration](https://images.example.test/quiet.png)" />,
    )

    const button = await waitFor(() =>
      getByRole('button', { name: 'Load remote image: A remote illustration' }),
    )
    expect(container.querySelector('img[src^="https://"]')).not.toBeInTheDocument()

    fireEvent.click(button)
    expect(button).toBeDisabled()
    expect(button).toHaveTextContent('Loading image…')
  })

  it('syncs non-empty local image titles and removes an empty runtime title', () => {
    const { imageNode, view } = localImageNodeViewTestHarness('diagram.png', 'Diagram', 'Schema A')
    const root = view.dom as HTMLElement

    expect(root.querySelector('img')).toHaveAttribute('title', 'Schema A')
    expect(view.update?.(imageNode('diagram.png', 'Diagram', 'Schema B'), [], {} as never)).toBe(
      true,
    )
    expect(root.querySelector('img')).toHaveAttribute('title', 'Schema B')
    expect(view.update?.(imageNode('diagram.png', 'Diagram', ''), [], {} as never)).toBe(true)
    expect(root.querySelector('img')).not.toHaveAttribute('title')
    expect(view.update?.(imageNode('diagram.png', 'Diagram', null), [], {} as never)).toBe(true)
    expect(root.querySelector('img')).not.toHaveAttribute('title')
    view.destroy?.()
  })

  it('syncs remote loaded image alt and title without reloading the source', () => {
    const createdImages: HTMLImageElement[] = []
    const createElement = document.createElement.bind(document)
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((
      tagName: string,
      options?: ElementCreationOptions,
    ) => {
      const element = createElement(tagName, options)
      if (tagName.toLowerCase() === 'img') createdImages.push(element as HTMLImageElement)
      return element
    }) as typeof document.createElement)

    try {
      const { imageNode, view } = localImageNodeViewTestHarness(
        'https://images.example.test/diagram.png',
        'Remote diagram',
        'Remote A',
      )
      const root = view.dom as HTMLElement
      const button = root.querySelector('button')!
      fireEvent.click(button)
      const image = createdImages.at(-1)!

      expect(root).toHaveClass('remote-image-view')
      expect(image).toHaveAttribute('alt', 'Remote diagram')
      expect(image).toHaveAttribute('title', 'Remote A')
      fireEvent.load(image)
      expect(root.querySelector('img')).toBe(image)

      expect(
        view.update?.(
          imageNode('https://images.example.test/diagram.png', 'Updated diagram', 'Remote B'),
          [],
          {} as never,
        ),
      ).toBe(true)
      expect(image).toHaveAttribute('alt', 'Updated diagram')
      expect(image).toHaveAttribute('title', 'Remote B')
      expect(
        view.update?.(
          imageNode('https://images.example.test/diagram.png', 'Updated diagram', ''),
          [],
          {} as never,
        ),
      ).toBe(true)
      expect(image).not.toHaveAttribute('title')
      expect(
        view.update?.(
          imageNode('https://images.example.test/diagram.png', 'Updated diagram', null),
          [],
          {} as never,
        ),
      ).toBe(true)
      expect(image).not.toHaveAttribute('title')
      expect(createdImages).toHaveLength(1)
      view.destroy?.()
    } finally {
      createElementSpy.mockRestore()
    }
  })

  it('uses the stable image root for NodeSelection without changing the document', () => {
    const { mount, transactions, view } = imageSelectionTestView()
    try {
      const before = view.state.doc
      const root = view.dom.querySelector<HTMLElement>('.local-image-view')!

      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 1)))
      expect(root).toHaveClass('ProseMirror-selectednode')
      expect(view.state.doc.eq(before)).toBe(true)
      expect(transactions).toEqual([0])

      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)))
      expect(root).not.toHaveClass('ProseMirror-selectednode')
      expect(view.state.doc.eq(before)).toBe(true)
      expect(transactions).toEqual([0, 0])
    } finally {
      view.destroy()
      mount.remove()
    }
  })

  it.each([
    ['error', 'missing.png'],
    ['empty', ''],
  ])('keeps the %s image placeholder selected through its stable image root', (state, source) => {
    const { mount, view } = imageSelectionTestView(source)
    try {
      const root = view.dom.querySelector<HTMLElement>('.local-image-view')!
      if (state === 'error') fireEvent.error(root.querySelector('img')!)
      expect(root.querySelector('.local-image-placeholder')).toHaveAttribute(
        'data-image-state',
        state,
      )

      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 1)))
      expect(root).toHaveClass('ProseMirror-selectednode')
      expect(root.querySelector('.local-image-placeholder')).toBeInTheDocument()
    } finally {
      view.destroy()
      mount.remove()
    }
  })

  it('keeps a broken local image node and Markdown intact when loading fails', async () => {
    const markdown = '![Broken alt](missing.png "Broken title")\n\nAfter\n'
    const onMarkdownChange = vi.fn()
    const { container } = render(
      <MilkdownEditor
        documentPath="/documents/note.md"
        initialMarkdown={markdown}
        onMarkdownChange={onMarkdownChange}
      />,
    )
    const editor = await waitFor(() => {
      const element = container.querySelector<HTMLElement>('.ProseMirror')
      expect(element).toBeInTheDocument()
      return element!
    })
    const image = await waitFor(() => {
      const element = container.querySelector<HTMLImageElement>('.local-image-view img')
      expect(element).toBeInTheDocument()
      return element!
    })
    const before = proseMirrorDocJSON(editor)
    const updateCount = onMarkdownChange.mock.calls.length

    fireEvent.error(image)

    await waitFor(() =>
      expect(
        container.querySelector('.local-image-placeholder[data-image-state="error"]'),
      ).toHaveTextContent('Broken alt'),
    )
    expect(
      container.querySelector('.local-image-placeholder[data-image-state="error"]'),
    ).toHaveTextContent('Could not load image')
    expect(proseMirrorDocJSON(editor)).toEqual(before)
    const documentJson = proseMirrorDocJSON(editor) as { content: unknown[] }
    expect(documentJson.content[0]).toMatchObject({
      content: [
        { type: 'image', attrs: { src: 'missing.png', alt: 'Broken alt', title: 'Broken title' } },
      ],
    })
    expect(onMarkdownChange).toHaveBeenCalledTimes(updateCount)

    const paragraph = editor.querySelector<HTMLElement>(':scope > p:last-child')!
    paragraph.textContent = 'After!'
    fireEvent.input(paragraph, { data: '!', inputType: 'insertText' })
    await waitFor(() =>
      expect(onMarkdownChange.mock.calls.at(-1)?.[0]).toContain(
        '![Broken alt](missing.png "Broken title")',
      ),
    )
    expect(onMarkdownChange.mock.calls.at(-1)?.[0]).not.toContain('<br />')
  })

  it('renders an empty image source as inert chrome without changing its node or Markdown', async () => {
    const onMarkdownChange = vi.fn()
    const { container } = render(
      <MilkdownEditor initialMarkdown={'![]()\n\nAfter\n'} onMarkdownChange={onMarkdownChange} />,
    )
    const editor = await waitFor(() => {
      const element = container.querySelector<HTMLElement>('.ProseMirror')
      expect(element).toBeInTheDocument()
      return element!
    })
    const placeholder = await waitFor(() => {
      const element = container.querySelector<HTMLElement>(
        '.local-image-placeholder[data-image-state="empty"]',
      )
      expect(element).toBeInTheDocument()
      return element!
    })
    const before = proseMirrorDocJSON(editor)
    const updateCount = onMarkdownChange.mock.calls.length

    expect(placeholder).toHaveAttribute('contenteditable', 'false')
    expect(placeholder).toHaveTextContent('Could not load image')
    expect(container.querySelector('.local-image-view img')).not.toBeInTheDocument()
    expect((before as { content: unknown[] }).content[0]).toMatchObject({
      content: [{ type: 'image', attrs: { src: '', alt: '', title: null } }],
    })
    await Promise.resolve()
    expect(proseMirrorDocJSON(editor)).toEqual(before)
    expect(onMarkdownChange).toHaveBeenCalledTimes(updateCount)

    const paragraph = editor.querySelector<HTMLElement>(':scope > p:last-child')!
    paragraph.textContent = 'After!'
    fireEvent.input(paragraph, { data: '!', inputType: 'insertText' })
    await waitFor(() => expect(onMarkdownChange.mock.calls.at(-1)?.[0]).toContain('![]()'))
    expect(onMarkdownChange.mock.calls.at(-1)?.[0]).not.toContain('<br />')
  })

  it('updates local image states on one stable root and ignores stale image events', () => {
    const { imageNode, view } = localImageNodeViewTestHarness('a.png', 'Diagram', 'Title')
    const root = view.dom as HTMLElement
    const imageA = root.querySelector('img')!

    expect(view.update?.(imageNode('b.png'), [], {} as never)).toBe(true)
    const imageB = root.querySelector('img')!
    expect(imageB).not.toBe(imageA)
    expect(root.dataset.imageState).toBe('loading')

    fireEvent.error(imageA)
    fireEvent.load(imageA)
    expect(root.querySelector('img')).toBe(imageB)
    expect(root.dataset.imageState).toBe('loading')

    fireEvent.load(imageB)
    expect(root.dataset.imageState).toBe('loaded')
    expect(view.update?.(imageNode('missing.png'), [], {} as never)).toBe(true)
    const missing = root.querySelector('img')!
    fireEvent.error(missing)
    expect(root.dataset.imageState).toBe('error')
    expect(root.querySelector('.local-image-placeholder')).toHaveTextContent('Diagram')

    expect(view.update?.(imageNode('valid.png'), [], {} as never)).toBe(true)
    const valid = root.querySelector('img')!
    fireEvent.load(valid)
    expect(view.dom).toBe(root)
    expect(root.dataset.imageState).toBe('loaded')
    expect(root.querySelector('.local-image-placeholder')).not.toBeInTheDocument()
    view.destroy?.()
  })

  it('ignores only mutations inside the local image NodeView chrome', () => {
    const { view } = localImageNodeViewTestHarness('missing.png', 'Diagram')
    const root = view.dom as HTMLElement
    const image = root.querySelector('img')!
    const outside = document.createElement('p')
    document.body.append(outside)

    expect(
      view.ignoreMutation?.({ type: 'attributes', target: image } as unknown as MutationRecord),
    ).toBe(true)
    expect(
      view.ignoreMutation?.({ type: 'childList', target: root } as unknown as MutationRecord),
    ).toBe(true)
    expect(
      view.ignoreMutation?.({ type: 'attributes', target: outside } as unknown as MutationRecord),
    ).toBe(false)
    view.destroy?.()
  })

  it('does not send a Markdown document path to the local image protocol', async () => {
    const { container } = render(
      <MilkdownEditor initialMarkdown="![Unexpected document](/Users/example/notes.md)" />,
    )

    await waitFor(() =>
      expect(container.querySelector('.invalid-local-image')).toHaveTextContent(
        'Unexpected document',
      ),
    )
    expect(container.querySelector('img:not(.ProseMirror-separator)')).not.toBeInTheDocument()
  })
})

it.each(['loading', 'loaded'] as const)(
  'reuses a %s local img and never assigns src for alt/title edits',
  (state) => {
    const { imageNode, view } = localImageNodeViewTestHarness('diagram.png', 'Before', 'Title')
    const root = view.dom as HTMLElement
    const image = root.querySelector('img')!
    if (state === 'loaded') fireEvent.load(image)
    const src = vi.spyOn(HTMLImageElement.prototype, 'src', 'set')
    try {
      const load = image.onload,
        error = image.onerror
      view.update?.(imageNode('diagram.png', 'After', 'New title'), [], {} as never)
      expect(root.querySelector('img')).toBe(image)
      expect(image).toHaveAttribute('alt', 'After')
      expect(image).toHaveAttribute('title', 'New title')
      expect(image.onload).toBe(load)
      expect(image.onerror).toBe(error)
      expect(root.dataset.imageState).toBe(state)
      expect(src).not.toHaveBeenCalled()
      if (state === 'loading') {
        fireEvent.error(image)
        expect(root.querySelector('.local-image-placeholder')).toHaveTextContent('After')
        expect(root.querySelector('.local-image-placeholder')).not.toHaveTextContent('Before')
      }
    } finally {
      src.mockRestore()
      view.destroy?.()
    }
  },
)

it.each(['', 'missing.png'])(
  'updates a local placeholder description without retrying %s',
  (source) => {
    const { imageNode, view } = localImageNodeViewTestHarness(source, 'Before', 'Title')
    const root = view.dom as HTMLElement
    if (source) fireEvent.error(root.querySelector('img')!)
    const placeholder = root.querySelector('.local-image-placeholder')!
    const src = vi.spyOn(HTMLImageElement.prototype, 'src', 'set')
    try {
      view.update?.(imageNode(source, 'After', 'Updated'), [], {} as never)
      expect(root.querySelector('.local-image-placeholder')).toBe(placeholder)
      expect(placeholder).toHaveAttribute('title', 'Updated')
      expect(placeholder).toHaveAttribute('aria-label', 'After. Could not load image')
      view.update?.(imageNode(source, '', null), [], {} as never)
      expect(placeholder.querySelector('.local-image-placeholder__alt')).toBeNull()
      expect(placeholder).not.toHaveAttribute('title')
      expect(root.querySelector('img')).toBeNull()
      expect(src).not.toHaveBeenCalled()
    } finally {
      src.mockRestore()
      view.destroy?.()
    }
  },
)

it('keeps local img identity through real attribute undo/redo and isolates saved callbacks after src changes', async () => {
  const { history, undo, redo } = await import('@milkdown/prose/history')
  const { EditorState } = await import('@milkdown/prose/state')
  const { mount, view } = imageSelectionTestView()
  const src = vi.spyOn(HTMLImageElement.prototype, 'src', 'set')
  try {
    view.updateState(
      EditorState.create({ schema: view.state.schema, doc: view.state.doc, plugins: [history()] }),
    )
    const root = view.dom.querySelector('.local-image-view')!
    const image = root.querySelector('img')!
    const oldLoad = image.onload!,
      oldError = image.onerror!
    const attrs = view.state.doc.nodeAt(1)!.attrs
    view.dispatch(
      view.state.tr.setNodeMarkup(1, undefined, { ...attrs, alt: 'Edited', title: 'Edited title' }),
    )
    expect(root.querySelector('img')).toBe(image)
    expect(image).toHaveAttribute('alt', 'Edited')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(root.querySelector('img')).toBe(image)
    expect(image).toHaveAttribute('alt', 'Diagram')
    expect(redo(view.state, view.dispatch)).toBe(true)
    expect(root.querySelector('img')).toBe(image)
    expect(image).toHaveAttribute('title', 'Edited title')
    expect(src).not.toHaveBeenCalled()
    view.dispatch(view.state.tr.setNodeMarkup(1, undefined, { ...attrs, src: 'next.png' }))
    const next = root.querySelector('img')!
    expect(next).not.toBe(image)
    oldLoad.call(image, new Event('load'))
    oldError.call(image, new Event('error'))
    expect(root.querySelector('img')).toBe(next)
    expect(root).toHaveAttribute('data-image-state', 'loading')
    const nextLoad = next.onload!
    view.destroy()
    nextLoad.call(next, new Event('load'))
    expect(root.childElementCount).toBe(0)
  } finally {
    src.mockRestore()
    view.destroy()
    mount.remove()
  }
})
