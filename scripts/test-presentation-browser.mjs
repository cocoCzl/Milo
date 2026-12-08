// Real React/Milkdown; isolated synthetic documents and simulated native IPC.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, output, errors, settle } from './browserHarness.mjs'

const results = []
const checkFirstMount = process.env.MILO_PRESENTATION_FIRST_MOUNT === '1'
const ready = (page) =>
  page.locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy=false]').waitFor()
const resizeCount = (page, expected) =>
  page.waitForFunction(
    (count) => (window.__miloListenerCounts()['window:resize:false'] ?? 0) === count,
    expected,
  )
let checkingPage
let checkingCase
try {
  const content = '# Diagram\n\n```mermaid\nflowchart LR; A-->B\n```\n'
  const page = await open({ content, tabs: 3, locale: 'en', instrument: true })
  const mermaidRequests = []
  page.on('request', (request) => {
    if (/\/mermaid(?:\.core|-|\.js)/.test(request.url())) mermaidRequests.push(request.url())
  })
  const original = await page.locator('.ProseMirror').elementHandle()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.locator('.source-editor textarea').waitFor()
  await resizeCount(page, 0)
  await settle(page)
  assert.equal(mermaidRequests.length, 0, 'Edit → Source must not request Mermaid')
  assert.equal(await page.locator('.mermaid-preview iframe').count(), 0)
  assert.equal(await page.locator('.source-editor textarea').inputValue(), content)
  assert.equal(
    await page.evaluate(() => window.__miloListenerCounts()['window:resize:false'] ?? 0),
    0,
  )
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await page.locator('.mermaid-preview iframe').waitFor()
  await resizeCount(page, 0)
  assert.equal(
    await page.evaluate(() => window.__miloListenerCounts()['window:resize:false'] ?? 0),
    0,
  )
  const firstPanel = page.locator('.document-panel').first()
  await page.getByRole('tab', { name: 'tab-2.md', exact: true }).click()
  await ready(page)
  // Exercise visited-tab reactivation. Development StrictMode can finish an
  // older async editor teardown during the first mount (especially WebKit).
  // The production-build run separately checks the ordinary mount path.
  if (!checkFirstMount) {
    await page.getByRole('tab', { name: 'outline-long.md', exact: true }).click()
    await ready(page)
    await page.getByRole('tab', { name: 'tab-2.md', exact: true }).click()
    await ready(page)
  }
  await resizeCount(page, 1)
  const firstFrame = await firstPanel.locator('.mermaid-preview iframe').elementHandle()
  // The background Read view must not react to theme changes with new rendering.
  await page.locator('.app-shell').evaluate((shell) => {
    shell.dataset.theme = 'dark'
  })
  await settle(page)
  assert.equal(await firstPanel.locator('[data-mermaid=ready]').count(), 0)
  assert(
    await firstFrame.evaluate(
      (frame) => frame === document.querySelector('.mermaid-preview iframe'),
    ),
  )
  assert.equal(await firstPanel.locator('.mermaid-preview:visible').count(), 0)
  const countBefore = await page.evaluate(
    () => window.__miloListenerCounts()['window:resize:false'],
  )
  assert.equal(countBefore, 1, 'only the active Edit tab owns BlockHandle geometry listening')
  await page.getByRole('tab', { name: 'tab-3.md', exact: true }).click()
  await ready(page)
  if (!checkFirstMount) {
    await page.getByRole('tab', { name: 'tab-2.md', exact: true }).click()
    await ready(page)
    await page.getByRole('tab', { name: 'tab-3.md', exact: true }).click()
    await ready(page)
  }
  await resizeCount(page, 1)
  assert.equal(await page.locator('.ProseMirror').count(), 3, 'retain visited editor owners')
  assert.equal(
    await page.evaluate(() => window.__miloListenerCounts()['window:resize:false']),
    countBefore,
    'visited tabs must not accumulate BlockHandle resize subscriptions',
  )
  await page.getByRole('tab', { name: 'outline-long.md', exact: true }).click()
  await ready(page)
  await firstPanel.locator('[data-mermaid=ready]').waitFor()
  await resizeCount(page, 0)
  assert(await original.evaluate((editor) => editor === document.querySelector('.ProseMirror')))
  assert.equal(await page.evaluate(() => window.__miloListenerCounts()['window:resize:false']), 0)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.setViewportSize({ width: 720, height: 520 })
  await page.getByRole('tab', { name: 'tab-2.md', exact: true }).click()
  await ready(page)
  await page.getByRole('tab', { name: 'outline-long.md', exact: true }).click()
  await ready(page)
  await resizeCount(page, 1)
  await firstPanel.locator('h1').hover({ position: { x: 2, y: 10 } })
  await settle(page)
  const restoredHandle = await page.locator('.block-handle').boundingBox()
  const restoredHeading = await firstPanel.locator('h1').boundingBox()
  assert(restoredHandle.x + restoredHandle.width <= restoredHeading.x)
  assert.equal(await page.evaluate(() => window.__miloListenerCounts()['window:resize:false']), 1)
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), 0)
  results.push({
    preview:
      'Edit→Source no request/iframe; background theme ignored; Read resumed; editor retained',
    background: 'resize count stable after three visited tabs',
  })
  await page.close()

  const blocks =
    '# Heading 标题\n\nParagraph 正文 with enough words to wrap over narrow windows.\n\n- List item 列表\n\n> Quote 引用\n\n```text\nCode 代码\n```\n\n| Table 表格 | Value |\n| --- | --- |\n| Cell | Text |\n'
  for (const [width, height, uiZoom, docZoom, focus] of [
    [720, 520, 140, 100, false],
    [720, 520, 90, 160, false],
    [720, 520, 100, 80, false],
    [1280, 820, 100, 100, false],
    [1280, 820, 140, 160, false],
    [720, 520, 140, 100, true],
    [1000, 820, 100, 100, true],
  ]) {
    const page = await open({ content: blocks, locale: 'en', width, height, uiZoom, docZoom })
    checkingPage = page
    if (focus) await page.evaluate(() => window.__miloOutlineTest.command('toggle-focus-mode'))
    if (focus) await page.locator('.app-shell--focus-mode').waitFor()
    const editor = page.locator('.ProseMirror')
    const measurements = []
    for (const selector of ['h1', ':scope > p', 'li p', 'blockquote p', 'pre', 'th p']) {
      checkingCase = { width, height, uiZoom, docZoom, focus, selector }
      const block = editor.locator(selector).first()
      await block.scrollIntoViewIfNeeded()
      await block.click()
      // Activate through the same left-edge hover corridor used to reach the
      // portaled button, including after Focus changes the article's position.
      await block.hover({ position: { x: 2, y: 10 } })
      const handle = page.getByRole('button', { name: 'Add block', exact: true })
      await handle.waitFor()
      await settle(page)
      const box = await handle.boundingBox()
      const textRects = await block.evaluate((block) => {
        const range = document.createRange()
        range.selectNodeContents(block)
        return [...range.getClientRects()].map(({ left, right, top, bottom }) => ({
          left,
          right,
          top,
          bottom,
        }))
      })
      assert(box.x >= 0 && box.x + box.width <= width, 'handle stays inside window')
      for (const text of textRects) {
        assert(
          !(
            box.x < text.right &&
            box.x + box.width > text.left &&
            box.y < text.bottom &&
            box.y + box.height > text.top
          ),
          `${selector} text overlaps handle at ${width}/${uiZoom}/${docZoom}/focus=${focus}`,
        )
      }
      // Keyboard activation, traversal and dismissal must keep working in the gutter.
      await handle.focus()
      await page.keyboard.press('Enter')
      const menu = page.getByRole('menu', { name: 'Add block', exact: true })
      await menu.waitFor()
      const menuBox = await menu.boundingBox()
      assert(
        menuBox.x >= 0 &&
          menuBox.x + menuBox.width <= width &&
          menuBox.y >= 0 &&
          menuBox.y + menuBox.height <= height,
      )
      // Opening/scrolling the portaled menu can put the stationary pointer on
      // More Headings. Keep hover out of this keyboard-only check: Escape
      // intentionally closes a submenu before it closes the main menu.
      await page.mouse.move(width - 1, height - 1)
      await page.keyboard.press('ArrowDown')
      const submenu = menu.getByRole('menu', { name: 'More Headings', exact: true })
      await submenu.waitFor({ state: 'hidden' })
      assert(
        await menu
          .getByRole('menuitemradio', { name: 'Body text', exact: true })
          .evaluate((item) => item === document.activeElement),
      )
      const checkHoverSubmenu = focus && width === 720 && selector === 'blockquote p'
      if (checkHoverSubmenu) {
        // Reproduce the CI failure state deliberately instead of allowing a
        // layout-dependent hover to change how many Escape presses are needed.
        const more = menu.getByRole('menuitem', { name: 'More Headings', exact: true })
        await more.hover()
        await submenu.waitFor()
        await page.mouse.move(width - 1, height - 1)
        await page.keyboard.press('Escape')
        await submenu.waitFor({ state: 'hidden' })
        assert(await menu.isVisible(), 'first Escape closes only the hovered submenu')
        assert(await more.evaluate((item) => item === document.activeElement))
      }
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      measurements.push({ selector, handle: box, textRects, checkHoverSubmenu })
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), 0)
    await editor.locator('h1').click()
    await page.screenshot({
      path: `${output}/block-gutter-${width}-${uiZoom}-${docZoom}-${focus}.png`,
    })
    results.push({ width, height, uiZoom, docZoom, focus, measurements })
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(`${output}/presentation.json`, JSON.stringify(results, null, 2))
  console.log(
    `PASS preview eligibility/background subscriptions and seven block-gutter configurations (${process.env.MILO_BROWSER || 'chromium'}; simulated IPC)`,
  )
} catch (error) {
  await writeFile(
    `${output}/failed-presentation.json`,
    JSON.stringify(
      { browser: process.env.MILO_BROWSER || 'chromium', case: checkingCase, error: String(error) },
      null,
      2,
    ),
  )
  await checkingPage?.screenshot({ path: `${output}/failed-presentation.png` })
  throw error
} finally {
  await browser.close()
}
