import { Schema } from '@milkdown/prose/model'
import type { EditorView, NodeView } from '@milkdown/prose/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageNodeView } from './imageNodeView'

const native = vi.hoisted(() => ({
  convert: vi.fn((path: string) => `https://asset.localhost/${encodeURIComponent(path)}`),
}))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, convertFileSrc: native.convert }))

const schema = new Schema({
  nodes: {
    doc: { content: 'inline*' },
    image: {
      inline: true,
      group: 'inline',
      attrs: { src: {}, alt: { default: '' }, title: { default: '' } },
    },
    text: { group: 'inline' },
  },
})
const views: NodeView[] = []
beforeEach(() => native.convert.mockClear())
afterEach(() => {
  for (const view of views.splice(0)) view.destroy?.()
})

function imageView(src: string, path: string | null) {
  const create = createImageNodeView(
    { current: path },
    {
      current: {
        loadImage: 'Load image',
        loadImageError: 'Image error',
        loadingImage: 'Loading',
        loadRemoteImage: (alt: string) => `Load remote ${alt}`,
      },
    },
  )
  const view = create(
    schema.nodes.image.create({ src }),
    {} as EditorView,
    () => 0,
    [],
    {} as never,
  )
  views.push(view)
  return view.dom as HTMLElement
}

describe('native image path conversion', () => {
  it.each([
    [
      String.raw`C:\中文 #100%\start.md`,
      'assets/图%20%23%2520.png',
      String.raw`C:\中文 #100%\assets\图 #%20.png`,
    ],
    [
      String.raw`\\server\share\Notes\start.md`,
      '../assets/a%23b.png',
      String.raw`\\server\share\assets\a#b.png`,
    ],
    [
      String.raw`\\?\UNC\server\share\Notes\start.md`,
      '../assets/a.png',
      String.raw`\\?\UNC\server\share\assets\a.png`,
    ],
    [String.raw`\\?\C:\Notes\start.md`, '../assets/a.png', String.raw`\\?\C:\assets\a.png`],
    [
      '/notes/中文 #100%/start.md',
      './assets/a%23b%2520.png',
      '/notes/中文 #100%/assets/a#b%20.png',
    ],
    ['/notes/start.md', './a%5Cb.png', '/notes/a\\b.png'],
    [null, 'file:///C:/Images/a%23100%25.png', String.raw`C:\Images\a#100%.png`],
    [null, String.raw`\\?\C:\Images\a#100%.png`, String.raw`\\?\C:\Images\a#100%.png`],
  ])(
    'passes only a native filesystem path to the asset protocol: %s / %s',
    (documentPath, src, expected) => {
      const root = imageView(src, documentPath)
      expect(native.convert).toHaveBeenCalledExactlyOnceWith(expected)
      expect(root.querySelector('img')?.getAttribute('src')).toBe(
        `https://asset.localhost/${encodeURIComponent(expected)}`,
      )
    },
  )
  it('separates a URI fragment from a filename containing #', () => {
    const root = imageView('./a%23b.svg#part', 'C:/Notes/start.md')
    expect(native.convert).toHaveBeenCalledExactlyOnceWith(String.raw`C:\Notes\a#b.svg`)
    expect(root.querySelector('img')?.getAttribute('src')).toBe(
      `https://asset.localhost/${encodeURIComponent(String.raw`C:\Notes\a#b.svg`)}#part`,
    )
  })
  it.each(['./bad%.png', './a%2Fb.png', './a%5Cb.png', './NUL.png', 'javascript:alert(1)'])(
    'keeps malformed or non-local references inert: %s',
    (src) => {
      const root = imageView(src, 'C:/Notes/start.md')
      expect(native.convert).not.toHaveBeenCalled()
      expect(root.querySelector('img')).toBeNull()
      expect(root.dataset.imageState).toBe('error')
    },
  )
  it('retains embedded images and the explicit remote-image control', () => {
    const embedded = 'data:image/png;base64,iVBORw=='
    expect(imageView(embedded, 'C:/Notes/start.md').querySelector('img')?.getAttribute('src')).toBe(
      embedded,
    )
    expect(
      imageView('https://images.example.test/a.png', 'C:/Notes/start.md').querySelector('button'),
    ).not.toBeNull()
    expect(native.convert).not.toHaveBeenCalled()
  })
})
