import { win32 } from 'node:path'
import { fileURLToPath as nodeFileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  fileName,
  filePathKey,
  filePathToURL,
  fileURLToPath,
  isAbsoluteFilePath,
  parentPath,
  relativeFilePath,
  resolveLocalFileReference,
  watchEventMayAffect,
} from './filePath'

const windowsPaths = [
  String.raw`C:\中文 空格\a#100%.md`,
  'C:/中文 空格/a#100%.md',
  String.raw`C:\root.md`,
  String.raw`\\server\share\中文 空格\a#100%.md`,
  String.raw`\\server\share\root.md`,
  String.raw`\\?\C:\中文 空格\a#100%.md`,
  String.raw`\\?\UNC\server\share\中文 空格\a#100%.md`,
]

describe('literal filesystem paths', () => {
  it.each(windowsPaths)('gets the parent and name of %s using Windows semantics', (path) => {
    expect(filePathKey(parentPath(path)!)).toBe(filePathKey(win32.dirname(path)))
    expect(fileName(path)).toBe(win32.basename(path))
    expect(isAbsoluteFilePath(path)).toBe(true)
  })
  it('keeps root separators and POSIX backslashes as filename characters', () => {
    expect(parentPath('C:\\root.md')).toBe('C:\\')
    expect(parentPath(String.raw`\\server\share\root.md`)).toBe('\\\\server\\share\\')
    expect(parentPath(String.raw`\\?\C:\root.md`)).toBe('\\\\?\\C:\\')
    expect(parentPath('/root.md')).toBe('/')
    expect(fileName('/notes/a\\b#100%.md')).toBe('a\\b#100%.md')
    expect(parentPath('/notes/a\\b#100%.md')).toBe('/notes')
    expect(parentPath('C:relative.md')).toBeNull()
    expect(parentPath('file:///C:/note.md')).toBeNull()
    expect(fileName('C:relative.md')).toBe('relative.md')
  })
  it('normalizes ordinary aliases without collapsing case-sensitive identities', () => {
    expect(filePathKey(String.raw`\\?\C:\Notes\A.md`)).toBe(filePathKey('c:/Notes/A.md'))
    expect(filePathKey('C:/Notes/A.md')).not.toBe(filePathKey('C:/Notes/a.md'))
    expect(filePathKey('C:/Notes/A.md')).not.toBe(filePathKey('C:/notes/A.md'))
    expect(filePathKey('/notes/A.md')).not.toBe(filePathKey('/notes/a.md'))
    expect(filePathKey(String.raw`\\?\C:\Notes.\A.md`)).not.toBe(
      filePathKey(String.raw`C:\Notes.\A.md`),
    )
    expect(filePathKey(String.raw`\\?\C:\Notes\NUL.md`)).not.toBe(
      filePathKey(String.raw`C:\Notes\NUL.md`),
    )
    expect(filePathKey(String.raw`\\?\C:\Notes\a .md`)).toBe(
      filePathKey(String.raw`C:\Notes\a .md`),
    )
  })
  it.each([
    ['C:\\', 'C:\\中文\\note.md', '中文/note.md'],
    ['C:\\Notes\\', 'C:/Notes/中文 #%.md', '中文 #%.md'],
    ['\\\\server\\share\\', String.raw`\\server\share\子目录\a.md`, '子目录/a.md'],
    [String.raw`\\?\UNC\server\share\Notes`, String.raw`\\server\share\Notes\a.md`, 'a.md'],
    ['/notes/', '/notes/a\\b.md', 'a\\b.md'],
    ['C:/Notes', 'C:/notes/a.md', null],
    ['C:/Notes', 'C:/Notes-other/a.md', null],
    ['C:/Notes', 'C:/Notes/../../outside.md', null],
    ['C:/Notes', 'D:/Notes/a.md', null],
    [String.raw`\\server\share`, String.raw`\\server\other\a.md`, null],
    ['/notes', '/outside/a.md', null],
  ])('gets a component-bounded relative path from %s to %s', (root, path, expected) => {
    expect(relativeFilePath(root, path)).toBe(expected)
  })
  it('keeps notification uncertainty separate from path identity', () => {
    expect(watchEventMayAffect('c:/NOTES/a.md', String.raw`\\?\C:\Notes\A.md`)).toBe(true)
    expect(watchEventMayAffect('/notes/a.md', '/notes/A.md')).toBe(false)
    expect(filePathKey('C:/Notes/a.md')).not.toBe(filePathKey('C:/Notes/A.md'))
  })
})

describe('filesystem / file URL conversion', () => {
  it.each(windowsPaths)('matches the standard Windows path-to-URL conversion for %s', (path) => {
    // Node is an independent oracle; the browser implementation has no Node dependency.
    const expected = pathToFileURL(path, { windows: true }).href
    expect(filePathToURL(path)).toBe(expected)
    expect(fileURLToPath(expected, path)).toBe(win32.normalize(path))
  })
  it.each([
    '/notes/中文 空格/a#100%.md',
    '/notes/a\\b.md',
    '/notes/C:/100%20.md',
    '/C:/notes/a.md',
    '/a?b.md',
  ])('round-trips literal POSIX names without URL interpretation: %s', (path) => {
    expect(nodeFileURLToPath(filePathToURL(path)!, { windows: false })).toBe(path)
    expect(fileURLToPath(pathToFileURL(path, { windows: false }), path)).toBe(path)
    expect(fileURLToPath(filePathToURL(path)!, path)).toBe(path)
  })
  it('preserves special verbatim names without normalizing their namespace away', () => {
    const path = String.raw`\\?\C:\Notes.\a .png`
    expect(fileURLToPath(filePathToURL(path)!, path)).toBe(path)
    expect(filePathToURL(String.raw`\\?\C:\Notes\..\a.md`)).toBeNull()
    expect(filePathToURL(String.raw`\\?\C:/Notes/a.md`)).toBeNull()
  })
  it.each([
    'https://example.test/a.md',
    'file:///notes/a%2Fb.md',
    'file:///C:/Notes/a%5Cb.md',
    'file:///C:/Notes/bad%00.md',
    'file:///notes/bad%.md',
    'file:///notes/a.md?query',
    'file:///notes/a.md#anchor',
  ])('does not turn unsupported URLs into paths: %s', (url) => {
    expect(fileURLToPath(url)).toBeNull()
  })
})

describe('local URI references', () => {
  it.each(['CON.md', 'NUL.png', 'con .md', 'LPT1.png', 'COM¹.md'])(
    'does not resolve an ordinary Windows DOS device as a document/image file: %s',
    (name) => {
      expect(resolveLocalFileReference(encodeURIComponent(name), 'C:/Notes/start.md')).toBeNull()
      expect(
        resolveLocalFileReference(
          encodeURIComponent(name),
          String.raw`\\server\share\Notes\start.md`,
        ),
      ).toBeNull()
      expect(
        resolveLocalFileReference(`C:/Notes/${name}`, null, { allowWindowsPath: true }),
      ).toBeNull()
      expect(fileURLToPath(`file:///C:/Notes/${encodeURIComponent(name)}`)).toBeNull()
      expect(resolveLocalFileReference(encodeURIComponent(name), '/notes/start.md')?.path).toBe(
        `/notes/${name}`,
      )
      expect(
        resolveLocalFileReference(encodeURIComponent(name), String.raw`\\?\C:\Notes\start.md`)
          ?.path,
      ).toBe(`\\\\?\\C:\\Notes\\${name}`)
    },
  )
  it('does not confuse valid names or UNC share names with DOS devices', () => {
    expect(resolveLocalFileReference('CON%20file.md', 'C:/Notes/start.md')?.path).toBe(
      String.raw`C:\Notes\CON file.md`,
    )
    expect(resolveLocalFileReference('./a.md', String.raw`\\server\CON\start.md`)?.path).toBe(
      String.raw`\\server\CON\a.md`,
    )
    expect(filePathKey(String.raw`\\server\CON\Notes\a.md`)).toBe(
      filePathKey(String.raw`\\?\UNC\server\CON\Notes\a.md`),
    )
    expect(
      relativeFilePath(String.raw`\\server\CON\Notes`, String.raw`\\?\UNC\server\CON\Notes\a.md`),
    ).toBe('a.md')
  })
  it('retains an extended path longer than MAX_PATH without truncating the name or root', () => {
    const path =
      '\\\\?\\C:\\' +
      Array.from({ length: 7 }, (_, i) => `中文${i}-${'a'.repeat(40)}`).join('\\') +
      '\\a#100%.md'
    expect(path.length).toBeGreaterThan(260)
    expect(fileName(path)).toBe('a#100%.md')
    expect(fileURLToPath(filePathToURL(path)!, path)).toBe(path)
    expect(resolveLocalFileReference('./b%23%25.md#标题', path)?.path).toBe(
      parentPath(path)! + '\\b#%.md',
    )
  })
  it.each([
    [
      String.raw`C:\中文 #100%\start.md`,
      './图%20片%23%2520.png#部分',
      String.raw`C:\中文 #100%\图 片#%20.png`,
    ],
    [String.raw`C:\Notes\start.md`, String.raw`..\图片\a%23b.png`, String.raw`C:\图片\a#b.png`],
    [String.raw`\\server\share\Notes\start.md`, '../../a.png', String.raw`\\server\share\a.png`],
    [
      String.raw`\\?\UNC\server\share\Notes\start.md`,
      '/a.png',
      String.raw`\\?\UNC\server\share\a.png`,
    ],
    [String.raw`\\?\C:\Notes\start.md`, '../a.png', String.raw`\\?\C:\a.png`],
    ['/notes/a#100%/start.md', '../a%23%25.png', '/notes/a#%.png'],
    ['/notes/start.md', './a%5Cb.png', '/notes/a\\b.png'],
  ])('resolves URI %s / %s without losing its filesystem root', (base, reference, expected) => {
    expect(resolveLocalFileReference(reference, base)?.path).toBe(expected)
  })
  it('separates native absolute Windows strings from encoded file URLs', () => {
    const native = String.raw`C:\Images\a#100%.png`
    expect(resolveLocalFileReference(native, null)).toBeNull()
    expect(resolveLocalFileReference(native, null, { allowWindowsPath: true })).toEqual({
      path: native,
      hash: '',
      anchor: '',
    })
    expect(
      resolveLocalFileReference('file:///C:/Images/a%23100%25.png#icon', null, {
        allowFileURL: true,
      }),
    ).toEqual({ path: native, hash: '#icon', anchor: 'icon' })
    expect(resolveLocalFileReference('file:///C:/Images/a.png', null)).toBeNull()
  })
  it.each([
    '//example.test/a.md',
    String.raw`\\other\share\a.md`,
    './a%2Fb.md',
    './bad%.md',
    './a.md?query',
    './a.md#%00',
  ])('rejects ambiguous or malformed references %s', (href) => {
    expect(resolveLocalFileReference(href, 'C:/Notes/start.md')).toBeNull()
  })
})
