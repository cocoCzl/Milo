// Real App interactions with synthetic in-memory files. Native acceptance is separate.
import assert from 'node:assert/strict'
import { open, browser, output, errors, settle } from './browserHarness.mjs'
// A virtualized continuation is mounted only near the end of the tree.
async function treeEnd(page) {
  await page.locator('.file-sidebar__body').evaluate((body) => {
    body.scrollTop = body.scrollHeight
    body.dispatchEvent(new Event('scroll'))
  })
  await settle(page)
}
async function continuation(page, name = 'Load more…') {
  await treeEnd(page)
  await page.getByRole('button', { name, exact: true }).click()
  await settle(page)
}
try {
  for (const theme of ['light', 'dark', 'warm']) {
    const page = await open({
      width: 720,
      theme,
      locale: 'en',
      tabs: 20,
      content: 'Alpha alpha',
      sidebar: true,
    })
    const toggle = page.locator('.application-bar__sidebar-toggle')
    assert(await toggle.isVisible())
    await toggle.click()
    const drawer = page.getByRole('dialog', { name: 'Current folder' })
    await drawer.waitFor({ state: 'visible' })
    await page.screenshot({ path: `${output}/drawer-${theme}.png` })
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden' })
    assert(await toggle.evaluate((el) => el === document.activeElement))
    // Horizontal overflow must reveal every active tab without scrolling the page.
    await page.getByRole('tab', { name: 'tab-20.md', exact: true }).click()
    await page.locator('.document-panel:not([hidden]) .ProseMirror').waitFor()
    const bounds = await page.getByRole('tab', { name: 'tab-20.md', exact: true }).boundingBox()
    assert(bounds.x >= 0 && bounds.x + bounds.width <= 720)
    await page.getByRole('button', { name: 'Close tab-20.md', exact: true }).click()
    assert.equal(await page.getByRole('tab').count(), 19)
    await page
      .locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]')
      .waitFor()
    await page.locator('.document-panel:not([hidden]) .ProseMirror').click()
    // Closing/reopening find retains Aa and the matching/replacement scope.
    await page.keyboard.press('Meta+f')
    await page.getByRole('button', { name: 'Match case', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+f')
    assert.equal(
      await page
        .getByRole('button', { name: 'Match case', exact: true })
        .getAttribute('aria-pressed'),
      'true',
    )
    await page.getByRole('textbox', { name: 'Find in document', exact: true }).fill('alpha')
    await page.getByRole('status').filter({ hasText: '1 / 1' }).waitFor()
    await page.getByRole('textbox', { name: 'Replace', exact: true }).fill('中文')
    await page.getByRole('button', { name: 'Replace all', exact: true }).click()
    assert.equal(
      await page.locator('.document-panel:not([hidden]) .ProseMirror').innerText(),
      'Alpha 中文',
    )
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+z')
    await page.waitForFunction(
      () =>
        document.querySelector('.document-panel:not([hidden]) .ProseMirror').textContent ===
        'Alpha alpha',
    )
    await page.screenshot({ path: `${output}/tabs-${theme}.png` })
    await page.close()
  }
  const source = await open({ locale: 'en', content: 'Alpha alpha', tabs: 2 })
  await source.getByRole('button', { name: 'Source', exact: true }).click()
  const body = source.locator('.document-panel:not([hidden]) .source-editor textarea')
  await body.waitFor()
  await source.keyboard.press('Meta+f')
  const query = source.locator('.document-panel:not([hidden]) .source-find input')
  await query.fill('alpha')
  await body.click()
  await source.keyboard.press('Meta+f')
  assert.deepEqual(
    await query.evaluate((input) => ({
      focused: document.activeElement === input,
      value: input.value,
      selection: [input.selectionStart, input.selectionEnd],
    })),
    { focused: true, value: 'alpha', selection: [0, 5] },
  )
  await source.keyboard.type('Alpha')
  assert.equal(await query.inputValue(), 'Alpha')
  await source.keyboard.press('Escape')
  await source.keyboard.press('Meta+f')
  assert.equal(await query.inputValue(), '')
  assert(await query.evaluate((input) => document.activeElement === input))
  await source.keyboard.press('Escape')
  // The second restored file has not been read yet. Its failure must remain
  // actionable without creating a writable empty editor or removing its tab.
  await source.evaluate(() => {
    window.__miloOutlineTest.read = () => {
      throw new Error('Synthetic permission denied')
    }
  })
  await source.getByRole('tab', { name: 'tab-2.md', exact: true }).click()
  await source
    .getByRole('alert')
    .filter({ hasText: '/test/tab-2.md: Synthetic permission denied' })
    .waitFor()
  assert.equal(await source.getByRole('tab').count(), 2)
  assert.equal(await source.locator('.document-panel:not([hidden]) .ProseMirror').count(), 0)
  await source.evaluate(() => {
    delete window.__miloOutlineTest.read
  })
  await source.getByRole('button', { name: 'Retry', exact: true }).click()
  await source
    .locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]')
    .waitFor()
  assert.equal(
    await source.locator('.document-panel:not([hidden]) .ProseMirror').innerText(),
    'Alpha alpha',
  )
  assert.equal(await source.locator('.document-error:visible').count(), 0)
  await source.close()
  const files = await open({
    home: true,
    sidebar: true,
    folder: '/test',
    locale: 'en',
    uiZoom: 140,
  })
  await files.evaluate(() => {
    let failOnce = true
    window.__miloOutlineTest.browse = async ({ path, offset = 0 }) => {
      if (offset === 400 && failOnce) {
        failOnce = false
        throw new Error('Synthetic page error')
      }
      return {
        path,
        name: 'test',
        isDirectory: true,
        snapshotId: 'audit',
        children: Array.from({ length: 200 }, (_, i) => ({
          path: `/test/file-${offset + i}.md`,
          name: `file-${offset + i}.md`,
          isDirectory: false,
          children: [],
        })),
        nextOffset: offset < 400 ? offset + 200 : null,
      }
    }
  })
  await files.getByRole('button', { name: 'Refresh folder', exact: true }).click()
  await files.locator('.file-sidebar__file').first().waitFor()
  await continuation(files)
  await continuation(files)
  await continuation(files, 'Retry')
  await files.locator('.file-sidebar__windowed-tree').waitFor()
  assert((await files.locator('.file-sidebar__file').count()) < 80)
  await files.locator('.file-sidebar__windowed-tree button').first().focus()
  await files.keyboard.press('End')
  await files.getByRole('button', { name: 'file-599.md', exact: true }).waitFor()
  assert(
    await files
      .getByRole('button', { name: 'file-599.md', exact: true })
      .evaluate((el) => el === document.activeElement),
  )
  await files.keyboard.press('ArrowUp')
  assert(
    await files
      .getByRole('button', { name: 'file-598.md', exact: true })
      .evaluate((el) => el === document.activeElement),
  )
  await files.keyboard.press('Home')
  assert(
    await files
      .getByRole('button', { name: 'file-0.md', exact: true })
      .evaluate((el) => el === document.activeElement),
  )
  await files.close()
  const mixed = await open({
    home: true,
    folder: '/test',
    sidebar: true,
    locale: 'en',
    uiZoom: 140,
  })
  await mixed.evaluate(() => {
    const file = (path) => ({
      path,
      name: path.split('/').at(-1),
      isDirectory: false,
      children: [],
    })
    const rows = [
      { ...file('/test/sub'), isDirectory: true },
      ...Array.from({ length: 600 }, (_, i) => file(`/test/file-${String(i).padStart(5, '0')}.md`)),
    ]
    const test = window.__miloOutlineTest
    test.setFile('/test/file-00000.md', '# Preserved document')
    let held = false,
      failed = false
    test.browse = async ({ path, offset = 0 }) => {
      if (path === '/test/sub')
        return {
          ...file(path),
          isDirectory: true,
          children: [file(`${path}/inside.md`)],
          nextOffset: null,
        }
      const page = () => ({
        ...file(path),
        isDirectory: true,
        children: [
          ...rows.slice(offset, offset + 200),
          ...(offset ? [file('/test/file-00000.md')] : []),
        ],
        snapshotId: 'mixed',
        nextOffset: offset + 200 < rows.length ? offset + 200 : null,
      })
      if (offset === 200 && !held)
        return new Promise((resolve) => {
          test.finishDirectoryPage = () => {
            held = true
            resolve(page())
          }
        })
      if (offset === 400 && !failed) {
        failed = true
        throw new Error('Synthetic continuation failure')
      }
      return page()
    }
  })
  await mixed.getByRole('button', { name: 'Refresh folder', exact: true }).click()
  await mixed.locator('.file-sidebar__directory-toggle[title="/test/sub"]').click()
  await mixed.getByRole('button', { name: 'inside.md', exact: true }).waitFor()
  const current = mixed.locator('.file-sidebar__file[title="/test/file-00000.md"]')
  await current.click()
  await mixed.locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]').waitFor()
  await continuation(mixed)
  await mixed.waitForFunction(() => !!window.__miloOutlineTest.finishDirectoryPage)
  await mixed.locator('.file-sidebar__body').evaluate((el) => {
    el.scrollTop = 0
    el.dispatchEvent(new Event('scroll'))
  })
  await current.focus()
  const savedScroll = await mixed.evaluate(() => {
    window.__miloDirectoryFocusedRow = document.activeElement
    const body = document.querySelector('.file-sidebar__body')
    body.scrollTop = 75
    body.dispatchEvent(new Event('scroll'))
    return body.scrollTop
  })
  await mixed.evaluate(() => window.__miloOutlineTest.finishDirectoryPage())
  await mixed.locator('[data-row-count="402"]').waitFor()
  assert(await mixed.evaluate(() => document.activeElement === window.__miloDirectoryFocusedRow))
  assert.equal(await current.getAttribute('aria-current'), 'page')
  assert.equal(
    await mixed.locator('.file-sidebar__body').evaluate((el) => el.scrollTop),
    savedScroll,
  )
  await continuation(mixed)
  await mixed.getByRole('alert').filter({ hasText: 'Synthetic continuation failure' }).waitFor()
  await continuation(mixed, 'Retry')
  await mixed.locator('[data-row-count="602"]').waitFor()
  await continuation(mixed)
  await mixed.locator('[data-row-count="602"]').waitFor()
  assert((await mixed.locator('.file-sidebar__file').count()) < 80)
  await mixed.locator('.file-sidebar__body').evaluate((body) => {
    body.scrollTop = 0
    body.dispatchEvent(new Event('scroll'))
  })
  await settle(mixed)
  assert.equal(
    await mixed
      .locator('.file-sidebar__directory-toggle[title="/test/sub"]')
      .getAttribute('aria-expanded'),
    'true',
  )
  await mixed.evaluate(() => {
    const body = document.querySelector('.file-sidebar__body')
    body.scrollTop = 120
    body.dispatchEvent(new Event('scroll'))
  })
  await mixed.setViewportSize({ width: 720, height: 820 })
  await mixed.getByRole('button', { name: 'Show sidebar', exact: true }).click()
  await mixed.getByRole('dialog', { name: 'Current folder' }).waitFor()
  assert.equal(await current.getAttribute('aria-current'), 'page')
  assert.equal(await mixed.locator('.file-sidebar__body').evaluate((el) => el.scrollTop), 120)
  assert.equal(
    await mixed
      .locator('.file-sidebar__directory-toggle[title="/test/sub"]')
      .getAttribute('aria-expanded'),
    'true',
  )
  const last = mixed.locator('.file-sidebar__file[title="/test/file-00599.md"]')
  await current.focus()
  await mixed.keyboard.press('End')
  await last.waitFor()
  // macOS WebKit's default Tab traversal can skip buttons. Option+Tab uses
  // full-control navigation without changing the user's system preference.
  const tab =
    process.platform === 'darwin' && process.env.MILO_BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab'
  await mixed.keyboard.press(tab)
  await mixed.keyboard.press(`Shift+${tab}`)
  assert(await last.evaluate((el) => el === document.activeElement))
  await mixed.keyboard.press('Escape')
  await mixed.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: 3 themes; narrow drawer, focus, 20 tabs, case/replacement/undo; Source find refocus/query; lazy read error/retry; virtual files, page retry and keyboard at 140%',
  )
} finally {
  await browser.close()
}
