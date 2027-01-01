// Real App UI with synthetic IPC. This is not native save or IME acceptance.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output, settle } from './browserHarness.mjs'

const names = ['AJDBC_INTERVIEW_GUIDE.md', 'AJDBC_TECHNICAL_DESIGN.md']
const heading = '连接池生命周期与事务边界的一致性设计和故障恢复策略'
const content =
  '# AJDBC 技术设计\n\n' +
  Array.from(
    { length: 35 },
    (_, i) => `## ${i + 1}. ${heading}\n\nSynthetic document body ${i + 1}.\n\n`,
  ).join('')
const cases = []
async function ready(page) {
  await page.locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]').waitFor()
  await settle(page)
}
async function longTabs(page) {
  for (const name of names) {
    await page.evaluate(
      ({ name, content }) => {
        window.__miloOutlineTest.setFile(`/test/${name}`, content)
        window.__miloOutlineTest.open(`/test/${name}`)
      },
      { name, content },
    )
    await page.getByRole('tab', { name, exact: true }).waitFor()
    await ready(page)
  }
}
try {
  for (const theme of ['light', 'dark', 'warm']) {
    for (const uiZoom of [90, 120, 140]) {
      for (const width of [1600, 1150, 720]) {
        const page = await open({
          theme,
          uiZoom,
          width,
          locale: 'en',
          sidebar: true,
          folder: '/test',
          tabs: 8,
          content,
        })
        await longTabs(page)
        const originalText = await page
          .locator('.document-panel:not([hidden]) .ProseMirror')
          .innerText()
        const active = page.getByRole('tab', { name: names[1], exact: true })
        assert.equal(await active.getAttribute('title'), `/test/${names[1]}`)
        assert.equal(await page.getByRole('tab').count(), 10)
        await active.focus()
        await page.keyboard.press('ArrowLeft')
        await ready(page)
        assert.equal(
          await page
            .getByRole('tab', { name: names[0], exact: true })
            .getAttribute('aria-selected'),
          'true',
        )
        await page.getByRole('tab', { name: names[0], exact: true }).focus()
        await page.keyboard.press('End')
        await ready(page)
        const bounds = await active.boundingBox()
        assert(bounds.x >= 0 && bounds.x + bounds.width <= width)
        const titleBounds = await active.locator('.document-tab__title').boundingBox()
        const endBounds = await active.locator('.document-tab__name-end > span').boundingBox()
        const visibleEnd = await active.locator('.document-tab__name-end').boundingBox()
        assert(
          visibleEnd.width >= (56 * uiZoom) / 100,
          'the active tab must leave room for a meaningful filename suffix',
        )
        assert(
          endBounds.x + endBounds.width <= titleBounds.x + titleBounds.width + 1,
          'the distinguishing filename ending must remain visible even when the tab is compressed',
        )
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        // All actions retain the existing menu's keyboard traversal and dismissal.
        const more = page.getByRole('button', { name: 'More actions', exact: true })
        await more.focus()
        await page.keyboard.press('ArrowDown')
        const menu = page.getByRole('menu', { name: 'More actions', exact: true })
        await menu.waitFor()
        assert.equal(await menu.getByRole('separator').count(), 2)
        for (const [name, icon] of [
          ['Copy file path', '.lucide-copy'],
          ['Hide sidebar', '.lucide-panel-left-close'],
          ['Enter focus mode', '.lucide-focus'],
        ]) {
          const item = menu.getByRole('menuitem', { name, exact: true })
          if (await item.count()) assert.equal(await item.locator(icon).count(), 1)
        }
        await page.keyboard.press('End')
        assert(
          await menu
            .getByRole('menuitem')
            .last()
            .evaluate((el) => el === document.activeElement),
        )
        await page.screenshot({ path: `${output}/navigation-menu-${theme}-${uiZoom}-${width}.png` })
        await page.keyboard.press('Escape')
        assert(await more.evaluate((el) => el === document.activeElement))
        // Quick Open is the same dialog; cancel returns to the discoverable entry.
        if (width <= 900) await page.locator('.application-bar__sidebar-toggle').click()
        const quick = page.getByRole('button', { name: 'Quick open', exact: true })
        assert.equal(
          await quick.locator('kbd').innerText(),
          (await page.evaluate(() => /Mac|iPhone|iPad|iPod/i.test(navigator.platform)))
            ? '⌘P'
            : 'Ctrl+P',
        )
        await quick.focus()
        await page.keyboard.press('Enter')
        const dialog = page.getByRole('dialog', { name: 'Quick open', exact: true })
        await dialog.waitFor()
        assert(await dialog.getByRole('combobox').evaluate((el) => el === document.activeElement))
        await page.keyboard.press('Escape')
        assert(await quick.evaluate((el) => el === document.activeElement))
        if (width <= 900) {
          // Successful navigation must release both modal focus traps.
          await quick.click()
          await dialog.getByRole('combobox').fill('short')
          await page.getByRole('option').first().waitFor()
          await page.keyboard.press('Enter')
          await page.getByRole('tab', { name: 'short.md', exact: true }).waitFor()
          await ready(page)
          assert.equal(await page.getByRole('dialog').count(), 0)
          assert(
            await page
              .locator('.document-panel:not([hidden]) .ProseMirror')
              .evaluate((el) => el === document.activeElement),
          )
          await active.click()
          await ready(page)
        }
        // Outline has its own scrolling and does not move the document selection.
        const toggle = page.locator('.outline-toggle')
        if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
          if (await toggle.isVisible()) await toggle.click()
          else {
            await more.click()
            await menu.getByRole('menuitem', { name: 'Open outline', exact: true }).click()
          }
        }
        const outline = page.getByRole('navigation', { name: 'Outline', exact: true })
        await outline.waitFor()
        await outline.locator('.editor-outline__pin').click()
        if (width >= 1150) await page.locator('.outline-resize-handle').waitFor()
        const text = outline
          .getByRole('button', { name: `1. ${heading}`, exact: true })
          .locator('span')
        assert.equal(await text.evaluate((el) => getComputedStyle(el).webkitLineClamp), '2')
        const stageTop = await page.locator('.document-stage').evaluate((el) => el.scrollTop)
        await outline.locator('.editor-outline__body').evaluate((el) => {
          el.scrollTop = 300
        })
        assert.equal(await page.locator('.document-stage').evaluate((el) => el.scrollTop), stageTop)
        if (await page.locator('.outline-resize-handle').isVisible()) {
          const handle = page.getByRole('separator', { name: /Outline width/ })
          const previous = Number(await handle.getAttribute('aria-valuenow'))
          await handle.focus()
          await page.keyboard.press('Shift+ArrowLeft')
          assert.equal(
            Number(await handle.getAttribute('aria-valuenow')),
            Math.min(previous + 32, Number(await handle.getAttribute('aria-valuemax'))),
          )
          const box = await handle.boundingBox()
          await page.mouse.move(box.x + box.width / 2, box.y + 80)
          await page.mouse.down()
          await page.mouse.move(box.x + 24, box.y + 80, { steps: 4 })
          await page.mouse.up()
          assert(Number(await handle.getAttribute('aria-valuenow')) < previous + 32)
          await page.waitForFunction(() =>
            window.__miloOutlineTest.settingsWrites.some((s) => s.outlineWidth !== 288),
          )
        }
        await page.screenshot({
          path: `${output}/navigation-layout-${theme}-${uiZoom}-${width}.png`,
        })
        assert.equal(
          await page.locator('.document-panel:not([hidden]) .ProseMirror').innerText(),
          originalText,
        )
        assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), 0)
        cases.push({
          theme,
          uiZoom,
          width,
          tabs: 10,
          keyboard: true,
          focus: true,
          contentUnchanged: true,
        })
        await page.close()
      }
    }
  }
  // New entry keeps the existing no-folder choice and cancellation contract.
  const home = await open({ home: true, sidebar: true, locale: 'en' })
  await home.evaluate(() => {
    window.__miloOutlineTest.pickedFolder = null
  })
  const quick = home.getByRole('button', { name: 'Quick open', exact: true })
  await quick.click()
  await home.waitForFunction(() => window.__miloOutlineTest.pickCalls === 1)
  assert.equal(await home.getByRole('dialog').count(), 0)
  assert(await quick.evaluate((el) => el === document.activeElement))
  await home.close()
  const state = await open({
    width: 1600,
    sidebar: true,
    folder: '/test',
    locale: 'en',
    content: '# Original\n\nBody.',
  })
  const editor = state.locator('.document-panel:not([hidden]) .ProseMirror')
  await state.evaluate(() => {
    window.__miloOutlineTest.writeError = 'Synthetic permission denied'
  })
  await editor.focus()
  await state.keyboard.press('Control+End')
  await state.keyboard.type(' retained-marker')
  const changed = await editor.innerText()
  await state.waitForFunction(
    () => document.querySelector('.document-tab--active .document-tab__dirty').textContent === '•',
  )
  await editor.evaluate((el) => {
    window.__navigationEditor = el
  })
  await state.locator('.outline-toggle').click()
  await state.locator('.editor-outline__pin').click()
  const handle = state.getByRole('separator', { name: /Outline width/ })
  await handle.focus()
  await state.keyboard.press('Home')
  assert.equal(await handle.getAttribute('aria-valuenow'), '146')
  const closeBounds = await state
    .getByRole('navigation', { name: 'Outline', exact: true })
    .getByRole('button', { name: 'Close outline', exact: true })
    .boundingBox()
  assert(closeBounds.x + closeBounds.width <= 1600)
  const entry = state.getByRole('button', { name: 'Quick open', exact: true })
  await entry.click()
  await state.getByRole('dialog', { name: 'Quick open', exact: true }).waitFor()
  await state.keyboard.press('Escape')
  assert.equal(await editor.innerText(), changed)
  assert(await editor.evaluate((el) => el === window.__navigationEditor))
  assert.equal(await state.locator('.document-tab--active .document-tab__dirty').innerText(), '•')
  await editor.focus()
  await state.keyboard.press('Meta+z')
  await state.waitForFunction(
    () =>
      !document
        .querySelector('.document-panel:not([hidden]) .ProseMirror')
        .textContent.includes('retained-marker'),
  )
  await state.keyboard.press('Meta+Shift+z')
  await state.waitForFunction(() =>
    document
      .querySelector('.document-panel:not([hidden]) .ProseMirror')
      .textContent.includes('retained-marker'),
  )
  await state.evaluate(() => {
    window.__miloOutlineTest.writeError = false
  })
  await state.keyboard.press('Meta+s')
  await state.waitForFunction(() =>
    window.__miloOutlineTest.writes.some((w) => w.markdown.includes('retained-marker')),
  )
  for (const parent of ['one', 'two']) {
    await state.evaluate((parent) => {
      window.__miloOutlineTest.setFile(`/test/${parent}/same.md`, '# Same')
      window.__miloOutlineTest.open(`/test/${parent}/same.md`)
    }, parent)
    await state
      .getByRole('tab', { name: parent === 'one' ? 'same.md' : 'same.md two', exact: true })
      .waitFor()
    await ready(state)
  }
  assert.equal(
    await state.getByRole('tab', { name: 'same.md one', exact: true }).getAttribute('title'),
    '/test/one/same.md',
  )
  assert.equal(
    await state.getByRole('tab', { name: 'same.md two', exact: true }).getAttribute('title'),
    '/test/two/same.md',
  )
  await state.close()
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/navigation-results.json`,
    JSON.stringify({ cases, errors, source: 'browser simulated IPC' }, null, 2),
  )
  console.log(
    'PASS navigation UI: 27 theme/zoom/window cases, keyboard tabs/menu, outline resize/scroll, Quick Open cancel/open and folder choice cancellation',
  )
} finally {
  await browser.close()
}
