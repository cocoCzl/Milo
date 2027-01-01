// Real production UI, isolated in-memory file IPC. Keep layout assertions independent
// of machine timing and never move the caret between a keyboard action and its check.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output, settle } from './browserHarness.mjs'

const text =
  '# 窗边的笔记\n\n旅行之前，先记录下想去的地方。\n\n' +
  '## 行程\n\n### 重复标题\n\n第一天。\n\n### 重复标题\n\n第二天。\n\n' +
  '## ' +
  '很长的标题，中文与 English 混排 '.repeat(6) +
  '\n\n' +
  '\x60\x60\x60text\n# fence\n\x60\x60\x60\n\n#\n\n' +
  Array.from({ length: 28 }, (_, i) => '## 第 ' + (i + 1) + ' 节\n\n正文 ' + i + '。\n\n').join(
    '',
  ) +
  '## 最后一节\n\n结束。\n'
const report = []
const profile = process.env.MILO_LAYOUT_PROFILE === '1'
let page, checkpoint
const button = (name) => page.getByRole('button', { name, exact: true })
const pick = (selector) => page.locator(selector)
const click = (selector) => pick(selector).click()
const nav = '.editor-outline'
const peek = '.editor-outline--drawer'
const pin = '.editor-outline__pin'
const fixed = '.outline-inline-layer .editor-outline'
const toggle = '.outline-toggle'
const enter = '.application-bar__focus-toggle'
const exit = '.focus-mode-exit'
const article = '.document-panel:not([hidden]) .ProseMirror'
const source = '.source-editor:visible textarea'
const line = '.editor-outline__item'
const shown = (selector) => pick(selector).waitFor()
const gone = (selector) => pick(selector).waitFor({ state: 'detached' })
const resize = async (width, height = 690) => {
  await page.setViewportSize({ width, height })
  await settle(page)
}
const photo = async (name) => {
  await page.mouse.move(1, 1)
  await settle(page)
  await page.screenshot({ path: output + '/' + name + '.png' })
}
async function start(options) {
  page = await open(options)
  page.setDefaultTimeout(6000)
  await page.locator('.milkdown-editor[aria-busy=false]').first().waitFor()
  assert.equal(await pick(nav).count(), 0)
}
async function dock() {
  await click(toggle)
  await shown(peek)
  await click(pin)
  await shown(fixed)
}
async function articleLayout() {
  return pick(article).evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el.querySelector('h2:nth-of-type(2)'))
    return {
      box: el.getBoundingClientRect().toJSON(),
      lines: Array.from(range.getClientRects(), (r) => r.toJSON()),
      scroll: el.closest('.document-stage').scrollTop,
    }
  })
}
async function checkDrawer(layout) {
  const metrics = await pick(peek).evaluate((el) => {
    const stage = document.querySelector('.document-stage')
    const right = document
      .querySelector('.document-panel:not([hidden]) .ProseMirror')
      .getBoundingClientRect().right
    const box = el.getBoundingClientRect()
    const title = el.querySelector('.editor-outline__header > span')
    const body = el.querySelector('.editor-outline__body').getBoundingClientRect()
    const x = box.left + 3
    const y = body.top + 12
    return {
      width: box.width,
      gap: box.left - right,
      inset: stage.getBoundingClientRect().right - box.right,
      scrollbar: stage.offsetWidth - stage.clientWidth,
      background: getComputedStyle(el).backgroundColor,
      titleFits: title.scrollWidth <= title.clientWidth,
      hit: el.contains(document.elementFromPoint(x, y)),
      x,
      y,
    }
  })
  assert.equal(metrics.inset, Math.max(14, metrics.scrollbar))
  assert.match(metrics.background, /^rgb\(/)
  assert(metrics.titleFits && metrics.hit)
  if (layout === 'gutter') {
    assert(metrics.width >= 180 && metrics.width < 220)
    assert(metrics.gap >= 8 && metrics.gap < 9)
  } else {
    assert.equal(metrics.width, 220)
    if (layout === 'overlay') {
      assert(metrics.gap < 0)
      // This point sits over the article but inside the drawer's empty padding.
      await page.mouse.click(metrics.x, metrics.y)
      assert(await pick(peek).isVisible())
      assert(!(await pick(article).evaluate((el) => el === document.activeElement)))
    } else assert(metrics.gap >= 8)
  }
  return metrics
}
async function counts() {
  await settle(page)
  const listeners = await page.evaluate(() =>
    Object.fromEntries(Object.entries(window.__miloListenerCounts()).filter(([, n]) => n)),
  )
  if (!profile) return { listeners }
  const before = await page.evaluate(
    () => window.__miloOutlineTest.profiles.filter((p) => p.kind === 'snapshot').length,
  )
  await page.keyboard.press('Meta+Alt+Shift+d')
  await page.waitForFunction(
    (n) => window.__miloOutlineTest.profiles.filter((p) => p.kind === 'snapshot').length > n,
    before,
  )
  const { resources, watches } = await page.evaluate(
    () => window.__miloOutlineTest.profiles.filter((p) => p.kind === 'snapshot').at(-1).counts,
  )
  return { listeners, resources, watches }
}

try {
  checkpoint = 'keyboard'
  await start({
    locale: 'en',
    sidebar: true,
    width: 1280,
    height: 820,
    content: text,
    tabs: 2,
    instrument: true,
  })
  const editor = await pick(article).elementHandle()
  const original = await editor.evaluate((el) => el.pmViewDesc.node.toJSON())
  const box = await pick(article).boundingBox()
  await pick(toggle).focus()
  await page.keyboard.press('Enter')
  await shown(peek)
  assert(await pick(pin).evaluate((el) => el === document.activeElement))
  assert.deepEqual(await pick(article).boundingBox(), box)
  await checkDrawer('gutter')
  await resize(1440, 820)
  await checkDrawer('wide')
  await resize(1280, 820)
  await checkDrawer('gutter')
  assert.deepEqual(await pick(article).boundingBox(), box)
  await page.keyboard.press('Escape')
  await gone(nav)
  assert(await pick(toggle).evaluate((el) => el === document.activeElement))
  await click(toggle)
  await page.mouse.click(400, 300)
  await gone(nav)
  await click(toggle)
  assert.equal(await pick(line).count(), 34)
  await pick(line).last().focus()
  await page.keyboard.press('Enter')
  await gone(nav)
  assert(await pick(toggle).evaluate((el) => el === document.activeElement))
  assert(await pick('.document-stage').evaluate((s) => s.scrollTop > 0))
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await shown(fixed)
  assert(await pick(pin).evaluate((el) => el === document.activeElement))
  await pick(line).first().focus()
  await page.keyboard.press('Enter')
  assert.deepEqual(await editor.evaluate((el) => el.pmViewDesc.node.toJSON()), original)
  assert.deepEqual(await page.evaluate(() => window.__miloOutlineTest.writeAttempts), [])
  checkpoint = 'pin, tabs, modes, home'
  const listener = (key) => page.evaluate((key) => window.__miloListenerCounts()[key] ?? 0, key)
  const singleScroll = await listener('stage:scroll:false')
  await photo('long-en')
  await page.evaluate(() => window.__miloOutlineTest.open('/test/short.md'))
  await button('短文档').waitFor()
  assert.equal(await pick(line).count(), 1)
  await page.getByRole('tab').first().click()
  await shown(fixed)
  await page.keyboard.press('Control+Tab')
  await page.keyboard.press('Control+Shift+Tab')
  await shown(fixed)
  assert.equal(await listener('stage:scroll:false'), singleScroll)
  await button('Read').click()
  assert.equal(await pick(line).count(), 34)
  await click(enter)
  await shown(exit)
  await page.keyboard.press('Escape')
  await shown(fixed)
  assert.equal(await pick(article).getAttribute('contenteditable'), 'false')
  await button('Source').click()
  await shown(source)
  assert.equal(await pick(line).count(), 34)
  assert.equal(await listener('stage:scroll:false'), singleScroll - 1)
  assert.equal(await listener('source:scroll:false'), 1)
  assert.equal(await button('重复标题').count(), 2)
  await button('重复标题').nth(1).click()
  assert.equal(
    await pick(source).evaluate((el) => el.selectionStart),
    text.lastIndexOf('### 重复标题'),
  )
  await button('最后一节').click()
  const sourceState = () =>
    pick(source).evaluate((el) => ({
      top: el.scrollTop,
      from: el.selectionStart,
      to: el.selectionEnd,
      text: el.value,
    }))
  const selected = await sourceState()
  assert(selected.top > 0)
  assert.equal(selected.from, text.indexOf('## 最后一节'))
  await click(enter)
  await gone(nav)
  await page.keyboard.press('Escape')
  await shown(fixed)
  assert.deepEqual(await sourceState(), selected)
  assert(await pick(source).evaluate((el) => el === document.activeElement))
  await pick(source).evaluate((field) => {
    field.scrollTop = 0
  })
  await page.waitForFunction(
    () =>
      document.querySelector('.editor-outline__item[aria-current]')?.textContent === '窗边的笔记',
  )
  await pick(source).evaluate((field) => {
    field.scrollTop = field.scrollHeight / 2
  })
  await page.waitForFunction(() =>
    document.querySelector('.editor-outline__item[aria-current]')?.textContent?.startsWith('第 '),
  )
  await button('Edit').click()
  await gone('[data-source-match-mirror]')
  assert.equal(await listener('source:scroll:false'), 0)
  await shown(fixed)
  assert(
    await editor.evaluate(
      (el) => el === document.querySelector('.document-panel:not([hidden]) .ProseMirror'),
    ),
  )
  await click('.file-sidebar__home')
  await gone(nav)
  await button('Back to document').click()
  await shown(fixed)
  await click(pin)
  await shown(peek)
  assert.equal(await pick(pin).getAttribute('aria-pressed'), 'false')
  await click('.editor-outline__close')
  await gone(nav)
  await page.close()

  checkpoint = 'listener cleanup'
  await start({ locale: 'en', content: '# Title\n\nText\n', instrument: true })
  const owner = await pick(article).elementHandle()
  const closed = await counts()
  await dock()
  const opened = await counts()
  assert.equal(opened.listeners['stage:scroll:false'], closed.listeners['stage:scroll:false'] + 1)
  for (let i = 0; i < 10; i++) {
    await click(enter)
    await gone(nav)
    await click('.focus-mode-outline-trigger')
    await shown(peek)
    await page.keyboard.press('Escape')
    await gone(nav)
    await page.keyboard.press('Escape')
    await shown(fixed)
    await click('.editor-outline__close')
    await gone(nav)
    await click(toggle)
    await shown(fixed)
  }
  assert(await owner.evaluate((el) => el === document.querySelector('.ProseMirror')))
  const repeated = await counts()
  assert.deepEqual(repeated, opened)
  await click(toggle)
  await gone(nav)
  const end = await counts()
  assert.deepEqual(end, closed)
  await click('.document-tab__close')
  await shown('.document-empty-state')
  const disposed = await counts()
  if (profile) {
    assert.deepEqual(repeated.resources.editorViews, { created: 1, destroyed: 0, live: 1 })
    assert.deepEqual(disposed.resources.editorViews, { created: 1, destroyed: 1, live: 0 })
    assert.deepEqual(disposed.watches, { directories: 0, subscriptions: 0 })
  }
  report.push({ closed, opened, repeated, end, disposed })
  await page.close()

  checkpoint = 'dirty draft'
  page = await open({ home: true, sidebar: true, width: 1140, height: 540, locale: 'en' })
  page.setDefaultTimeout(6000)
  await button('New document').click()
  await shown(article)
  await dock()
  await pick(article).click()
  for (let i = 0; i < 20; i++) {
    await page.keyboard.insertText('草稿段落 ' + i)
    await page.keyboard.press('Enter')
  }
  await page.keyboard.type('EDIT-MILO-TAIL')
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft')
  await settle(page)
  const snapshot = () =>
    page.evaluate(() => ({
      text: document.querySelector('.ProseMirror').textContent,
      active: document.activeElement === document.querySelector('.ProseMirror'),
      selected: getSelection().toString(),
      anchor: getSelection().anchorOffset,
      focus: getSelection().focusOffset,
      top: document.querySelector('.document-stage').scrollTop,
      dirty: document.querySelector('.document-tab__dirty').textContent,
      writes: window.__miloOutlineTest.writeAttempts.length,
    }))
  const before = await snapshot()
  assert.equal(before.selected, 'MILO')
  assert(before.active && before.top > 0 && before.dirty === '•' && before.writes === 0)
  await click(enter)
  await shown(exit)
  assert.equal((await snapshot()).selected, 'MILO')
  await page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true })),
  )
  assert(await pick(exit).isVisible())
  await page.keyboard.press('Meta+f')
  await shown('.document-find')
  await page.keyboard.press('Escape')
  await gone('.document-find')
  await shown(exit)
  await click(exit)
  await shown(fixed)
  await settle(page)
  assert.deepEqual(await snapshot(), before)
  await page.keyboard.type('FOCUS')
  const changed = before.text.replace('MILO', 'FOCUS')
  assert.equal((await snapshot()).text, changed)
  await page.keyboard.press('Meta+z')
  assert.equal((await snapshot()).text, before.text)
  await page.keyboard.press('Meta+Shift+z')
  assert.equal((await snapshot()).text, changed)
  await page.close()

  checkpoint = 'source changes and full save'
  await start({ locale: 'en', content: text })
  await dock()
  await button('Source').click()
  const updated = text.replace('## 行程', '## 路线').replace('第一天', '第一个晴天')
  await pick(source).fill(updated)
  await button('路线').waitFor()
  await button('最后一节').click()
  assert.equal((await sourceState()).from, updated.indexOf('## 最后一节'))
  await button('Save document').click()
  await page.waitForFunction(() => window.__miloOutlineTest.writes.length > 0)
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown), updated)
  await button('Close outline-long.md').click()
  await shown('.document-empty-state')
  await page.evaluate(() => window.__miloOutlineTest.open('/test/outline-long.md'))
  await shown(article)
  await shown(fixed)
  await button('Source').click()
  assert.equal(await pick(source).inputValue(), updated)
  await page.close()

  checkpoint = 'source CRLF offsets and fenced content'
  const crlf =
    '---\r\ntitle: Demo\r\n---\r\n# One\r\n\r\n~~~\r\n> ~~~\r\n# hidden\r\n~~~\r\n\r\n## Two\r\n'
  await start({ locale: 'en', content: crlf })
  await dock()
  await button('Source').click()
  await shown(source)
  assert.deepEqual(await pick(line).allInnerTexts(), ['One', 'Two'])
  await button('Two').click()
  const jump = await sourceState()
  assert.equal(jump.text, crlf.replaceAll('\r\n', '\n'))
  assert.equal(jump.from, jump.text.indexOf('## Two'))
  assert.equal(jump.text.slice(jump.from, jump.to), '## Two')
  assert.deepEqual(await page.evaluate(() => window.__miloOutlineTest.writeAttempts), [])
  await page.close()

  checkpoint = 'source list boundaries and duplicate UTF-16 jumps'
  const blocks = [
    '---\ntitle: 笔记📝\n---\n中文📝',
    '- 示例\n  ~~~js\n  # 代码\n    ~~~\n\n# 正文',
    '- 示例\n    ~~~js\n  # 代码\n    ~~~\n\n# 正文',
    '- 事项 A\n- 事项 B\n---\n## 下一节',
    '1. 事项 A\n2. 事项 B\n---\n## 下一节',
    '-     # 代码\n\n# 正文',
    '- 列表内标题\n  ===',
  ].join('\n\n')
  await start({ locale: 'en', content: blocks.replaceAll('\n', '\r\n') })
  await dock()
  await button('Source').click()
  await shown(source)
  const targets = ['# 正文', '# 正文', '## 下一节', '## 下一节', '# 正文', '- 列表内标题']
  assert.deepEqual(
    await pick(line).allInnerTexts(),
    targets.map((s) => s.slice(s.indexOf(' ') + 1)),
  )
  let next = 0
  for (const [i, target] of targets.entries()) {
    await pick(line).nth(i).click()
    const state = await sourceState()
    const offset = blocks.indexOf(target, next)
    assert.equal(state.text, blocks)
    assert.equal(state.from, offset)
    assert.equal(state.to, offset + target.length)
    next = state.to
  }
  assert.deepEqual(await page.evaluate(() => window.__miloOutlineTest.writeAttempts), [])
  await page.close()

  for (const locale of ['zh-CN', 'en'])
    for (const theme of ['light', 'dark', 'warm'])
      for (const uiZoom of [100, 140]) {
        checkpoint = locale + '-' + theme + '-' + uiZoom
        await start({
          width: 1280,
          height: 820,
          sidebar: true,
          theme,
          locale,
          uiZoom,
          content: text,
        })
        await pick('.document-stage').evaluate((el) => {
          el.scrollTop = 100
        })
        await settle(page)
        const initial = await articleLayout()
        assert(initial.scroll > 0 && initial.lines.length > 1)
        await click(toggle)
        await shown(peek)
        const gutter = await checkDrawer('gutter')
        assert.deepEqual(await articleLayout(), initial)
        await resize(720, 600)
        const overlay = await checkDrawer('overlay')
        const narrow = await articleLayout()
        await page.keyboard.press('Escape')
        await gone(nav)
        assert.deepEqual(await articleLayout(), narrow)
        await click(toggle)
        await shown(peek)
        assert.deepEqual(await articleLayout(), narrow)
        await resize(1280, 820)
        assert.deepEqual(await checkDrawer('gutter'), gutter)
        assert.deepEqual(await articleLayout(), initial)
        await click(pin)
        await shown(fixed)
        const sizing = await pick(nav).boundingBox()
        assert(sizing.width >= 146 && sizing.width <= 198)
        const stage = await pick('.document-stage').boundingBox()
        assert(stage.x + stage.width <= sizing.x)
        const capture = checkpoint === 'en-dark-140'
        if (capture) await photo('wide')
        await resize(720, 600)
        if (uiZoom === 140) {
          await gone(nav)
          if (capture) await photo('minimum')
        } else {
          await shown(fixed)
          assert.equal((await pick(nav).boundingBox()).width, 146)
        }
        await resize(520)
        await gone(nav)
        if (capture) await photo('narrow')
        await click(toggle)
        await shown(peek)
        await checkDrawer('overlay')
        assert(
          await pick('.editor-outline__header > span').evaluate(
            (el) => el.scrollWidth <= el.clientWidth,
          ),
        )
        if (capture) await photo('narrow-peek')
        await page.keyboard.press('Escape')
        await resize(1280, 820)
        await shown(fixed)
        if (capture) await photo('restored')
        await resize(520)
        await gone(nav)
        await click(enter)
        await resize(1280, 820)
        await gone(nav)
        await page.keyboard.press('Escape')
        await shown(fixed)
        await click('.editor-outline__close')
        await resize(520)
        await resize(1280)
        assert.equal(await pick(nav).count(), 0)
        await click(toggle)
        await shown(fixed)
        await click(pin)
        await shown(peek)
        await page.keyboard.press('Escape')
        await click(toggle)
        await shown(peek)
        await page.close()
        report.push({ locale, theme, uiZoom, width: sizing.width, gutter, overlay })
      }
  assert.deepEqual(errors, [])
  console.log('PASS outline, focus, source, drafts, listener cleanup and 12 layout combinations')
} catch (error) {
  console.error(checkpoint)
  await page?.screenshot({ path: output + '/layout-failure.png' }).catch(() => {})
  throw error
} finally {
  await writeFile(output + '/layout.json', JSON.stringify({ checkpoint, report, errors }, null, 2))
  await browser.close()
}
