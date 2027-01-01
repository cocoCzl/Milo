// Exercise the production React and Milkdown surfaces. Only native IPC and
// Markdown fixtures are simulated by the shared harness.
import assert from 'node:assert/strict'
import { browser, errors, open, output, settle } from './browserHarness.mjs'

const paths = [
  '/test/outline-long.md',
  '/very/long/private/草稿/文章/同名.md',
  '/very/long/private/归档/文章/同名.md',
  '/test/' +
    '超长文件夹名称'.repeat(15) +
    '/' +
    'Long English title 与非常长的中文文档名'.repeat(2) +
    '.markdown',
  String.raw`\\server\share\unmounted.md`,
]
const palettes = {
  light: [
    '#ffffff',
    '#f6f6f6',
    '#ffffff',
    '#202020',
    '#5e5e5e',
    '#e6e6e6',
    '#e6e6e6',
    '#ededed',
    '#212121',
    '#ffffff',
    '#434343',
  ],
  dark: [
    '#1d1d1d',
    '#181818',
    '#272727',
    '#efefed',
    '#bfbfbd',
    '#353535',
    '#353535',
    '#343434',
    '#efefec',
    '#191919',
    '#eaeaea',
  ],
  warm: [
    '#fcf9f1',
    '#f3efe6',
    '#fffdf7',
    '#2e2b27',
    '#605c55',
    '#e4ded3',
    '#e6e0d4',
    '#ede8dc',
    '#2b2925',
    '#fffdf8',
    '#585349',
  ],
}
const button = (p, name) => p.getByRole('button', { name, exact: true })
try {
  const home = await open({
    home: true,
    sidebar: true,
    recentFiles: paths,
    locale: 'en',
    platform: 'Win32',
    width: 1200,
    height: 667,
  })
  home.setDefaultTimeout(6000)
  const rows = home.locator('.recent-file')
  const entries = () =>
    rows.evaluateAll((items) => items.filter((el) => el.offsetHeight > 0).map((el) => el.title))
  assert.deepEqual(await entries(), paths)
  assert.deepEqual(
    await home
      .locator('.recent-file__location')
      .allTextContents()
      .then((values) => values.slice(1, 3)),
    ['草稿 / 文章', '归档 / 文章'],
  )
  assert.equal(await home.locator('.recent-file__location svg:visible').count(), 3)
  assert.equal(await rows.nth(1).locator('.recent-file__name').innerText(), '同名.md')
  for (const [i, path] of paths.entries()) {
    const row = rows.nth(i)
    assert.equal(await row.getAttribute('title'), path)
    assert.equal(await row.getAttribute('aria-label'), path)
    const title = await row.locator('.recent-file__name').innerText()
    assert.equal((await row.innerText()).split(title).length, 2)
    assert(!(await row.innerText()).includes('/very/long/private'))
    assert(!(await row.innerText()).includes(path))
    assert(await row.locator('svg.lucide-file-text').isVisible())
  }
  assert.equal(await home.locator('.recent-file__excerpt').count(), 0)
  assert.equal(await rows.last().locator('.recent-file__location').innerText(), 'share')
  await home.setViewportSize({ width: 2100, height: 900 })
  await settle(home)
  const longRow = rows.nth(3)
  assert((await longRow.locator('.recent-file__name').boundingBox()).width > 300)
  assert(await longRow.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await longRow.hover()
  assert.equal(await longRow.getAttribute('title'), paths[3])
  await home.setViewportSize({ width: 1200, height: 667 })
  const checkCards = async (p, count, min, max) => {
    const buttons = p.locator('.recent-file:has(.recent-file__location svg:visible)')
    assert.equal(await buttons.count(), count)
    for (const row of await buttons.all()) {
      const box = await row.boundingBox()
      const folder = await row.locator('.recent-file__location').boundingBox()
      const name = await row.locator('.recent-file__name').boundingBox()
      assert(box.height >= min && box.height <= max, JSON.stringify(box))
      assert(folder.y > name.y + name.height)
      assert(folder.y + folder.height <= box.y + box.height)
      assert(await row.locator('svg.lucide-folder').isVisible())
    }
  }
  for (const [theme, expected] of Object.entries(palettes)) {
    const label = theme[0].toUpperCase() + theme.slice(1)
    await button(home, label).click()
    await home.locator(`[data-theme="${theme}"].app-shell`).waitFor()
    assert.deepEqual(
      await home.locator('.app-shell').evaluate((el) => {
        const style = getComputedStyle(el)
        return [
          'bg-editor',
          'bg-sidebar',
          'bg-elevated',
          'text-primary',
          'text-secondary',
          'border-default',
          'bg-active',
          'tab-selected',
          'action-fill',
          'action-ink',
          'focus-ring',
        ].map((key) =>
          style
            .getPropertyValue('--' + key)
            .trim()
            .toLowerCase(),
        )
      }),
      expected,
    )
    await checkCards(home, 3, 96, 108)
    const listLocation = await rows.last().locator('.recent-file__location').boundingBox()
    const listItem = await rows.last().boundingBox()
    assert(listLocation.x > listItem.x + listItem.width / 2)
    const mark = home.locator('.file-sidebar__brand-mark')
    await mark.evaluate((image) => image.decode())
    assert.deepEqual(
      await mark.evaluate((image) => [image.naturalWidth, image.naturalHeight]),
      [136, 82],
    )
    assert.match(
      await mark.getAttribute('src'),
      theme === 'dark' ? /penguin-dark/ : /penguin-light/,
    )
  }
  await button(home, 'Settings').click()
  const select = home.getByRole('combobox', { name: 'Home view' })
  for (const [name, count] of [
    ['List', 0],
    ['Cards', 3],
  ]) {
    await select.click()
    await home.getByRole('option', { name, exact: true }).click()
    await home.getByRole('listbox').waitFor({ state: 'detached' })
    assert.equal(await home.locator('.recent-file--card').count(), count)
    assert.deepEqual(await entries(), paths)
  }
  await button(home, 'Close preferences').click()
  await home.setViewportSize({ width: 520, height: 600 })
  await settle(home)
  assert.equal(await home.locator('.recent-file__location svg:visible').count(), 2)
  assert.deepEqual(await entries(), paths)
  await checkCards(home, 2, 96, 108)
  assert((await rows.nth(2).boundingBox()).height < 96)
  assert(await home.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await home.screenshot({ path: output + '/compact-home.png' })
  await button(home, 'Show all').click()
  assert.equal(await home.locator('.recent-file--card').count(), 0)
  assert.deepEqual(await entries(), paths)
  assert.deepEqual(await home.evaluate(() => window.__miloOutlineTest.reads), [])
  assert.deepEqual(
    await home.evaluate(() =>
      window.__miloOutlineTest.commands.filter((name) =>
        [
          'plugin:fs|watch',
          'recover_markdown_document_safe_v2',
          'browse_markdown_folder',
          'read_document_export_image',
        ].includes(name),
      ),
    ),
    [],
  )
  assert.equal(await home.locator('.ProseMirror, .source-editor, .mermaid-preview').count(), 0)
  assert.equal(
    await home.evaluate(
      () =>
        performance
          .getEntriesByType('resource')
          .filter((entry) =>
            /mermaid|prism|refractor|milkdowneditor|sourceeditor/i.test(entry.name),
          ).length,
    ),
    0,
  )
  await rows.nth(1).click()
  await home.getByRole('alert').filter({ hasText: 'Test file does not exist' }).waitFor()
  assert.deepEqual(await home.evaluate(() => window.__miloOutlineTest.reads), [paths[1]])
  assert.deepEqual(await entries(), paths)
  await home.screenshot({ path: output + '/missing-file.png' })
  await home.close()

  const content =
    '# Sample\n\n' +
    Array.from({ length: 30 }, (_, i) => `Line ${i} 中文\n\n`)
      .join('')
      .trimEnd() +
    '\n'
  const page = await open({
    sidebar: true,
    folder: '/test',
    tabs: 5,
    content,
    recentFiles: [paths[0], '/test/tab-2.md', '/test/tab-3.md', ...paths.slice(1)],
    locale: 'en',
    width: 1200,
    height: 667,
  })
  page.setDefaultTimeout(8000)
  const editor = page.locator('.document-panel:not([hidden]) .ProseMirror')
  const first = await editor.elementHandle()
  await page.locator('.document-stage').evaluate((el) => {
    el.scrollTop = 260
  })
  await settle(page)
  const sameEditor = async () =>
    assert(
      await first.evaluate(
        (el) => el === document.querySelector('.document-panel:not([hidden]) .ProseMirror'),
      ),
    )
  await page.locator('.file-sidebar__home').click()
  await page.locator('.recent-documents').waitFor()
  assert.match(await page.locator('.recent-file--card').first().innerText(), /Line 0 中文/)
  await checkCards(page, 3, 96, 108)
  assert.equal(await page.locator('.recent-file__excerpt').count(), 1)
  assert.deepEqual(await page.evaluate(() => window.__miloOutlineTest.reads), [paths[0]])
  assert.equal(await page.locator('.ProseMirror').count(), 1)
  await button(page, 'Dark').click()
  await button(page, 'Back to document').click()
  await settle(page)
  await sameEditor()
  assert.equal(await page.locator('.document-stage').evaluate((el) => el.scrollTop), 260)
  await page.locator('.file-sidebar__home').click()
  await page.locator('.recent-file[title="/test/tab-2.md"]').click()
  await page.getByRole('tab', { name: 'tab-2.md', selected: true }).waitFor()
  await editor.waitFor()
  await page.getByRole('tab').first().click()
  await settle(page)
  await sameEditor()
  assert.equal(await page.locator('.document-stage').evaluate((el) => el.scrollTop), 260)
  await page.getByRole('tab').nth(2).click()
  await editor.waitFor()
  await page.getByRole('tab').first().click()
  await page.locator('.file-sidebar__home').click()
  await checkCards(page, 3, 120, 148)
  assert.equal(await page.locator('.recent-file__excerpt:visible').count(), 3)
  assert.equal(await page.locator('.ProseMirror').count(), 3)
  assert.deepEqual(await page.evaluate(() => window.__miloOutlineTest.reads), [
    paths[0],
    '/test/tab-2.md',
    '/test/tab-3.md',
  ])
  assert(
    !(await page.evaluate(() =>
      JSON.stringify(window.__miloOutlineTest.settingsWrites).includes('Line 0 中文'),
    )),
  )
  await page.setViewportSize({ width: 520, height: 600 })
  await settle(page)
  assert.equal(await page.locator('.recent-file__excerpt:visible').count(), 2)
  assert((await page.locator('.recent-file').nth(2).boundingBox()).height < 96)
  await page.setViewportSize({ width: 1200, height: 667 })
  await button(page, 'Back to document').click()
  await sameEditor()
  await button(page, 'Hide sidebar').click()
  assert(await page.locator('.document-context .theme-switch').isVisible())
  await button(page, 'Warm').click()
  await page.setViewportSize({ width: 720, height: 520 })
  await settle(page)
  await sameEditor()
  await page.locator('.tab-switcher button').click()
  await page.getByRole('menuitemcheckbox', { name: '/test/tab-5.md' }).click()
  await editor.waitFor()
  const closeVisible = () =>
    page.locator('.document-tab--active .document-tab__close').evaluate((close) => {
      const strip = close.closest('.tab-strip').getBoundingClientRect()
      const bounds = close.getBoundingClientRect()
      return bounds.left >= strip.left - 1 && bounds.right <= strip.right + 1
    })
  assert(await closeVisible())
  await page.setViewportSize({ width: 640, height: 520 })
  await settle(page)
  assert(await closeVisible())
  await page.setViewportSize({ width: 720, height: 520 })
  await page.getByRole('tab').first().click()
  await sameEditor()
  await button(page, 'Source').click()
  const source = page.locator('.source-editor:visible textarea')
  assert.equal(await source.inputValue(), content)
  const edited = content + '\nSaved after Home.\n'
  await source.fill(edited)
  await page.getByRole('tab').nth(1).click()
  await page.getByRole('tab').first().click()
  assert.equal(await source.inputValue(), edited)
  await button(page, 'Edit').click()
  await editor.waitFor()
  await button(page, 'Save document').click()
  await page.waitForFunction(() => window.__miloOutlineTest.writes.length > 0)
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown), edited)
  await button(page, 'Close outline-long.md').click()
  await page.evaluate((path) => window.__miloOutlineTest.open(path), paths[0])
  await page.getByRole('tab', { name: 'outline-long.md', selected: true }).waitFor()
  await editor.waitFor()
  await button(page, 'Source').click()
  assert.equal(await source.inputValue(), edited)
  await page.evaluate(() => {
    const t = window.__miloOutlineTest
    t.setFile('/test/outline-long.markdown', '# Another document')
    t.open('/test/outline-long.markdown')
  })
  await page.getByRole('tab', { name: 'outline-long.markdown test', selected: true }).waitFor()
  for (const ext of ['md', 'markdown']) {
    const tab = page.getByRole('tab', { name: 'outline-long.' + ext + ' test', exact: true })
    assert.equal(await tab.locator('.document-tab__name').textContent(), 'outline-long.' + ext)
  }
  await page.close()

  // A pathless document cannot auto-save to disk. Exercise a real nonempty
  // selection and the editor's undo stack across a Home round trip.
  const draft = await open({ home: true, sidebar: true, locale: 'en', width: 1100, height: 520 })
  draft.setDefaultTimeout(8000)
  await button(draft, 'New document').click()
  const body = draft.locator('.ProseMirror')
  await body.click()
  for (let line = 0; line < 16; line++) {
    await draft.keyboard.insertText('草稿段落 ' + line)
    await draft.keyboard.press('Enter')
  }
  // Select away from the last insertion so ProseMirror starts a separate
  // history group for the replacement, even on a fast round trip.
  await draft.keyboard.type('EDIT-MILO-TAIL')
  for (let i = 0; i < 5; i++) await draft.keyboard.press('ArrowLeft')
  for (let i = 0; i < 4; i++) await draft.keyboard.press('Shift+ArrowLeft')
  await settle(draft)
  const draftEditor = await body.elementHandle()
  const snapshot = () =>
    draft.evaluate(() => ({
      text: document.querySelector('.ProseMirror').textContent,
      selection: getSelection().toString(),
      offset: document.querySelector('.document-stage').scrollTop,
      dirty: document.querySelector('.document-tab__dirty').textContent,
      writes: window.__miloOutlineTest.writeAttempts.length,
    }))
  const before = await snapshot()
  assert.equal(before.selection, 'MILO')
  assert(before.offset > 0)
  assert.equal(before.dirty, '•')
  assert.equal(before.writes, 0)
  await draft.locator('.file-sidebar__home').click()
  await draft.locator('.recent-documents').waitFor()
  await button(draft, 'Back to document').click()
  await settle(draft)
  assert(await draftEditor.evaluate((el) => el === document.querySelector('.ProseMirror')))
  assert.deepEqual(await snapshot(), before)
  await draft.keyboard.type('HOME')
  assert.equal(await body.textContent(), before.text.replace('EDIT-MILO', 'EDIT-HOME'))
  await draft.keyboard.press('Meta+z')
  assert.equal(await body.textContent(), before.text)
  await draft.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS Cold Home, folder suffixes, mixed/full excerpts, narrow list flow, no extra reads, draft selection/scroll/undo, same editor, save and reopen',
  )
} catch (error) {
  await browser
    .contexts()
    .at(-1)
    ?.pages()
    .at(-1)
    ?.screenshot({ path: output + '/home-failure.png' })
  throw error
} finally {
  await browser.close()
}
