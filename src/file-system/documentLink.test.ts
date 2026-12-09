import { describe, expect, it } from 'vitest'
import { isSupportedLink, resolveDocumentLink } from './documentLink'
describe('document link boundary', () => {
  it('rejects ordinary Windows DOS device references while retaining POSIX files', () => {
    expect(resolveDocumentLink('./CON.md', 'C:/Notes/start.md')).toBeNull()
    expect(resolveDocumentLink('./CON.md', '/notes/start.md')).toEqual({
      kind: 'document',
      path: '/notes/CON.md',
      anchor: '',
    })
  })
  it.each([
    [
      String.raw`C:\中文 #100%\start.md`,
      './指南%20%23%2520.MD#%E6%A0%87%E9%A2%98',
      String.raw`C:\中文 #100%\指南 #%20.MD`,
      '标题',
    ],
    ['C:/中文/start.md', String.raw`..\README.md#part`, String.raw`C:\README.md`, 'part'],
    ['C:\\start.md', '../README.md', String.raw`C:\README.md`, ''],
    [
      String.raw`\\server\share\中文\start.md`,
      './子目录/指南.md#标题',
      String.raw`\\server\share\中文\子目录\指南.md`,
      '标题',
    ],
    [
      String.raw`\\server\share\start.md`,
      '../../../root.md',
      String.raw`\\server\share\root.md`,
      '',
    ],
    [String.raw`\\?\C:\中文 #100%\start.md`, '../README.md', String.raw`\\?\C:\README.md`, ''],
    [
      String.raw`\\?\UNC\server\share\中文\start.md`,
      '../README.md#part',
      String.raw`\\?\UNC\server\share\README.md`,
      'part',
    ],
    ['/notes/a#100%/start.md', './a%23b%2520.md#part-%232', '/notes/a#100%/a#b%20.md', 'part-#2'],
  ])('resolves a relative Markdown URI from Windows/POSIX base %s', (base, href, path, anchor) => {
    expect(resolveDocumentLink(href, base)).toEqual({ kind: 'document', path, anchor })
  })
  it.each([
    ['./guide.md', '/notes/中文目录/guide.md', ''],
    ['../README.md', '/notes/README.md', ''],
    ['./中文%20文件.md#%E6%A0%87%E9%A2%98', '/notes/中文目录/中文 文件.md', '标题'],
    ['./a%23b.md#part', '/notes/中文目录/a#b.md', 'part'],
    ['#标题', '/notes/中文目录/start.md', '标题'],
    ['./guide.markdown#one', '/notes/中文目录/guide.markdown', 'one'],
  ])(
    'resolves %s without treating encoded filename characters as navigation',
    (href, path, anchor) => {
      expect(resolveDocumentLink(href, '/notes/中文目录/start.md')).toEqual({
        kind: 'document',
        path,
        anchor,
      })
    },
  )
  it('handles unnamed page anchors and external links separately', () => {
    expect(resolveDocumentLink('#part', null)).toEqual({
      kind: 'document',
      path: null,
      anchor: 'part',
    })
    expect(resolveDocumentLink('https://example.test/page', null)).toEqual({
      kind: 'external',
      url: 'https://example.test/page',
    })
  })
  it.each([
    'javascript:alert(1)',
    '//example.test/doc.md',
    'file:///etc/a.md',
    './image.png',
    './bad%00.md',
    './bad%.md',
    './doc.md?query',
  ])('rejects unsafe or unsupported %s', (href) => {
    expect(isSupportedLink(href)).toBe(false)
  })
})
