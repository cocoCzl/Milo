import { expect, it } from 'vitest'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { sourceHeadings } from './sourceHeadings'

const parser = unified().use(remarkParse).use(remarkGfm)

it.each([
  '- 示例\n  ~~~js\n  # 代码\n    ~~~\n\n# 正文',
  '- 示例\n    ~~~js\n  # 代码\n    ~~~\n\n# 正文',
  '- 事项 A\n- 事项 B\n---\n## 下一节',
  '1. 事项 A\n2. 事项 B\n---\n## 下一节',
  '-     # 代码\n\n# 正文',
  '-\t~~~js\n\t# 代码\n\t~~~\t\n\n# 正文',
  '1. 一级\n   - 子列表\n     \x60\x60\x60\n     # 跳过\n   ## 列表内\n\n# 正文',
  '- # 合法\n  ## 子标题\n  - ### 嵌套\n\n- 列表内标题\n  ---',
  '1. 文本\n   > > ~~~js\n   > > # 隐藏\n   > ## 引用\n\n# 正文',
  '> - 示例\n>     ~~~\n>   # 隐藏\n>   ~~~\n>   标题\n>   ===',
  '- 示例\n  ~~~\n  # 隐藏\n- # 另一个\n\n~~~\n# 隐藏',
  '标题 📝\n===\n\n- 示例\n      # 缩进\n\n## 重复',
])('matches remark block boundaries and source line starts for %s', (block) => {
  for (const eol of ['\n', '\r\n']) {
    const meta = '---\ntitle: 📝\n---\n'.replaceAll('\n', eol)
    const body = ('## 重复\n\n中文📝\n\n' + block).replaceAll('\n', eol)
    const expected: [number, string, number][] = []
    function visit(node: import('mdast').Nodes) {
      if (node.type === 'heading') {
        const pos = body.lastIndexOf('\n', node.position!.start.offset! - 1) + 1
        const label = node.children.map((n) => ('value' in n ? n.value : '')).join('')
        expected.push([node.depth, label, meta.length + pos])
      } else if ('children' in node) node.children.forEach(visit)
    }
    visit(parser.parse(body))
    const { headings } = sourceHeadings(meta + body, meta.length, 0)
    expect(headings.map((h) => [h.level, h.text, h.pos])).toEqual(expected)
  }
})

it('keeps incremental body and Setext edits equivalent to a fresh index', () => {
  let text = '- 中文\n  ~~~\n  围栏内\n  ~~~\n  正文\n  ---\n\n## 重复\n\n结尾\n\n## 重复'
  let index = sourceHeadings(text, 0, 0)
  for (const word of ['围栏内', '正文', '结尾']) {
    const caret = text.indexOf(word) + word.length
    text = text.slice(0, caret) + '📝' + text.slice(caret)
    index = sourceHeadings(text, 0, caret + 2, index)
    expect(index).toEqual(sourceHeadings(text, 0, 0))
  }
})

it('skips front matter, empty headings, indented code and hashes in both kinds of fences', () => {
  const meta = '---\n# meta\n---\n'
  const source =
    meta +
    [
      '# Top ###',
      '##',
      '### ###',
      '    # code',
      '~~~~md',
      '~~~',
      '# fenced',
      '~~~~',
      '\x60\x60\x60js',
      '# hidden',
      '\x60\x60\x60',
      '标题',
      '===',
      '## Same',
      '## Same',
      '###### End',
    ].join('\n')
  const { headings } = sourceHeadings(source, meta.length, 0)
  expect(headings.map((h) => [h.level, h.text])).toEqual([
    [1, 'Top'],
    [1, '标题'],
    [2, 'Same'],
    [2, 'Same'],
    [6, 'End'],
  ])
  expect(new Set(headings.map((h) => h.key)).size).toBe(5)
  expect(headings[3].pos).toBe(source.lastIndexOf('## Same'))
})
it('rebases UTF-16 offsets after a body edit and invalidates on fence edits', () => {
  const source = '# A\n\n中文\n\n## B\n\nend'
  const before = sourceHeadings(source, 0, 0)
  const updated = source.replace('中文', '中文📝')
  const after = sourceHeadings(updated, 0, 9, before)
  expect(after.headings[0]).toBe(before.headings[0])
  expect(after.headings[1].pos).toBe(before.headings[1].pos + 2)
  expect(sourceHeadings(updated + '!', 0, updated.length + 1, after).headings).toBe(after.headings)
  expect(sourceHeadings(updated.replace('中文', '~~~'), 0, 8, after).headings).toHaveLength(1)
})

it.each([
  '~~~\n> ~~~\n# hidden\n~~~',
  '> ~~~md\n> # hidden',
  '- ~~~\n  # hidden\n  ~~~',
  '1. ~~~md\n   # hidden',
  '> > ~~~\n> > # hidden\n> > ~~~',
])('keeps fences inside their own container: %s', (block) => {
  const text = block + '\n\n# Visible'
  const { headings } = sourceHeadings(text, 0, 0)
  expect(headings.map((h) => [h.text, h.pos])).toEqual([['Visible', text.indexOf('# Visible')]])
})

it('follows quote depth when identifying Setext and editing a fenced block', () => {
  const text = '> Quote\n> ---\n\n> ~~~\n> text\n> # hidden\n\n# End'
  const before = sourceHeadings(text, 0, 0)
  expect(before.headings.map((h) => h.text)).toEqual(['Quote', 'End'])
  const edited = text.replace('> text', 'text')
  expect(
    sourceHeadings(edited, 0, edited.indexOf('text'), before).headings.map((h) => h.text),
  ).toEqual(['Quote', 'hidden', 'End'])
})
