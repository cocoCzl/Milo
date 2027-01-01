import { expect, it } from 'vitest'
import { recentFileLabels } from './recentFileLabels'

it('uses the shortest distinguishing suffix for each individual document', () => {
  const paths = [
    '/Users/test/甲/共同/文章/随笔.md',
    '/Users/test/乙/共同/文章/随笔.md',
    '/Users/test/丙/其他/文章/随笔.md',
    '/Users/test/摘记/随笔.md',
    '/Users/test/摘记/问题.md',
    '/Users/test/摘记/问题.markdown',
    '/Users/test/甲/共同/文章/草稿.md',
  ]
  const labels = recentFileLabels(paths)
  expect(labels.map(({ location }) => location)).toEqual([
    '甲 / 共同 / 文章',
    '乙 / 共同 / 文章',
    '其他 / 文章',
    '摘记',
    '摘记',
    '摘记',
    '文章',
  ])
  expect(labels.map(({ title }) => title)).toEqual([
    '随笔.md',
    '随笔.md',
    '随笔.md',
    '随笔.md',
    '问题.md',
    '问题.markdown',
    '草稿',
  ])
  expect(labels.map(({ path }) => path)).toEqual(paths)
})

it('respects literal POSIX names, drive and UNC roots without showing namespace prefixes', () => {
  const paths = [
    '/文档/随\\笔/词.md',
    '/根目录.md',
    'C:/文本/稿.md',
    String.raw`\\?\D:\文本\稿.md`,
    String.raw`\\alpha\share\资料\计划.md`,
    String.raw`\\?\UNC\beta\share\资料\计划.md`,
    String.raw`\\server\独立共享\日记.md`,
  ]
  expect(recentFileLabels(paths).map(({ location }) => location)).toEqual([
    '随\\笔',
    '/',
    'C: / 文本',
    'D: / 文本',
    'alpha / share / 资料',
    'beta / share / 资料',
    '独立共享',
  ])
})
