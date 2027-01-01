// Real App/layout, synthetic IPC. No native performance or VoiceOver claim.
import assert from 'node:assert/strict'
import { open, browser, errors, settle } from './browserHarness.mjs'

try {
  for (const theme of ['light', 'dark', 'warm'])
    for (const uiZoom of [90, 140]) {
      const page = await open({
        home: true,
        folder: '/test',
        sidebar: true,
        locale: 'en',
        theme,
        uiZoom,
        width: 1280,
        height: 820,
      })
      await page.evaluate(() => {
        const file = (path) => ({
          path,
          name: path.split('/').at(-1),
          isDirectory: false,
          children: [],
        })
        const dir = (path) => ({ ...file(path), isDirectory: true })
        const test = window.__miloOutlineTest
        test.browse = async ({ path, offset = 0 }) => {
          if (path === '/test')
            return { ...dir(path), children: [dir('/test/sub'), file('/test/z.md')] }
          if (path === '/test/sub/leaf')
            return { ...dir(path), children: [file(`${path}/inside.md`)] }
          if (path !== '/test/sub') throw Error('unexpected fixture path')
          if (offset === 200 && !test.pageFailed) {
            test.pageFailed = true
            throw Error('Temporary permission failure: ' + 'long error detail '.repeat(70))
          }
          const children = [
            ...(test.prepend ? [file(`${path}/new.md`)] : []),
            dir(`${path}/leaf`),
            ...Array.from({ length: 450 }, (_, i) =>
              file(`${path}/file-${String(i).padStart(3, '0')}.md`),
            ),
          ]
          return {
            ...dir(path),
            children: children.slice(offset, offset + 200),
            snapshotId: 'tree-fixture',
            nextOffset: offset + 200 < children.length ? offset + 200 : null,
          }
        }
      })
      await page.getByRole('button', { name: 'Refresh folder', exact: true }).click()
      const sub = page.getByRole('button', { name: 'sub', exact: true })
      await sub.focus()
      await page.keyboard.press('ArrowRight')
      await page.getByRole('button', { name: 'leaf', exact: true }).waitFor()
      await page.keyboard.press('ArrowRight')
      assert.equal(await page.evaluate(() => document.activeElement.title), '/test/sub/leaf')
      await page.keyboard.press('ArrowRight')
      await page.getByRole('button', { name: 'inside.md', exact: true }).waitFor()
      await page.keyboard.press('ArrowRight')
      assert.equal(
        await page.evaluate(() => document.activeElement.title),
        '/test/sub/leaf/inside.md',
      )
      assert.equal(
        await page
          .getByRole('treeitem', { name: 'inside.md', exact: true })
          .getAttribute('aria-level'),
        '3',
      )
      await page.keyboard.press('ArrowLeft')
      assert.equal(await page.evaluate(() => document.activeElement.title), '/test/sub/leaf')
      await page.keyboard.press('End')
      assert.equal(await page.evaluate(() => document.activeElement.title), '/test/z.md')
      await page.keyboard.press('ArrowUp')
      assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Load more…')
      await page.keyboard.press('Enter')
      const alert = page.getByRole('alert').filter({ hasText: 'Temporary permission failure' })
      await alert.waitFor()
      // A tall error is measured, never clipped to the regular entry height.
      await settle(page)
      const errorLayout = await alert.evaluate((el) => {
        const wrapper = el.parentElement,
          next = wrapper.nextElementSibling
        return {
          content: el.getBoundingClientRect().height,
          slot: wrapper.getBoundingClientRect().height,
          nextTop: next?.getBoundingClientRect().top,
          bottom: wrapper.getBoundingClientRect().bottom,
        }
      })
      assert(errorLayout.content > 100)
      assert(errorLayout.slot >= errorLayout.content)
      assert(errorLayout.nextTop >= errorLayout.bottom - 1)
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowUp')
      assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Retry')
      await page.keyboard.press('Enter')
      await page.locator('[data-row-count="404"]').waitFor()
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Enter')
      await page.locator('[data-row-count="454"]').waitFor()
      // The complete last child is reachable by keyboard, despite bounded DOM.
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowUp')
      assert.equal(await page.evaluate(() => document.activeElement.title), '/test/sub/file-449.md')
      await page.keyboard.press('PageUp')
      const pagedPath = await page.evaluate(() => document.activeElement.title)
      assert.notEqual(pagedPath, '/test/sub/file-449.md')
      await page.keyboard.press('PageDown')
      assert((await page.locator('.file-sidebar__tree button').count()) < 100)
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      assert.equal(
        await page.evaluate(() => document.activeElement.title),
        '/test/sub/leaf/inside.md',
      )
      await page.locator('.file-sidebar__body').evaluate((el) => {
        el.scrollTop = el.scrollHeight
        el.dispatchEvent(new Event('scroll'))
      })
      await settle(page)
      assert.equal(
        await page.evaluate(() => document.activeElement.title),
        '/test/sub/leaf/inside.md',
      )
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft') // collapse leaf
      await page.keyboard.press('ArrowLeft') // return to sub
      await page.keyboard.press('ArrowLeft') // collapse sub
      await page.locator('[data-row-count="2"]').waitFor()
      assert.equal(await sub.getAttribute('aria-expanded'), 'false')
      const reads = await page.evaluate(() => window.__miloOutlineTest.browseCalls.length)
      await page.keyboard.press('Enter')
      await page.locator('[data-row-count="453"]').waitFor()
      assert.equal(await page.evaluate(() => window.__miloOutlineTest.browseCalls.length), reads)
      // Refresh via the pinned directory action while a retained child is the
      // scroll anchor; inserting one preceding entry must not move that child.
      await page.keyboard.press('Home')
      await page.locator('.file-sidebar__body').evaluate((body) => {
        const tree = document.querySelector('.file-sidebar__windowed-tree')
        const height = tree.querySelector('[data-tree-kind="entry"]').getBoundingClientRect().height
        const base =
          tree.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop
        body.scrollTop = base + 152 * height + 7
        body.dispatchEvent(new Event('scroll'))
      })
      const anchor = page.locator('.file-sidebar__file[title="/test/sub/file-150.md"]')
      await anchor.waitFor()
      await settle(page)
      const before = await anchor.evaluate((el) => el.getBoundingClientRect().top)
      await page.evaluate(() => {
        window.__miloOutlineTest.prepend = true
      })
      await page
        .getByRole('button', { name: 'Refresh sub', exact: true })
        .evaluate((el) => el.click())
      await page.locator('[data-row-count="203"]').waitFor()
      await settle(page)
      assert(
        Math.abs((await anchor.evaluate((el) => el.getBoundingClientRect().top)) - before) < 2,
        'refresh anchor moved',
      )
      // Reveal the pinned focus via keyboard rather than keeping all rows as DOM.
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowRight')
      const child = page.getByRole('button', { name: 'leaf', exact: true })
      await child.focus()
      await page.keyboard.press('ArrowRight')
      await page.getByRole('button', { name: 'inside.md', exact: true }).waitFor()
      const scrollTop = await page.locator('.file-sidebar__body').evaluate((el) => el.scrollTop)
      await page.setViewportSize({ width: 720, height: 820 })
      await page.getByRole('button', { name: 'Show sidebar', exact: true }).click()
      await page.getByRole('dialog', { name: 'Current folder' }).waitFor()
      assert.equal(await sub.getAttribute('aria-expanded'), 'true')
      assert.equal(await child.getAttribute('aria-expanded'), 'true')
      assert(
        Math.abs(
          (await page.locator('.file-sidebar__body').evaluate((el) => el.scrollTop)) - scrollTop,
        ) < 2,
      )
      await child.focus()
      await page.keyboard.press('End')
      const tab =
        process.platform === 'darwin' && process.env.MILO_BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab'
      await page.keyboard.press(tab)
      await page.keyboard.press(`Shift+${tab}`)
      assert.equal(await page.evaluate(() => document.activeElement.title), '/test/z.md')
      await page.keyboard.press('Escape')
      await page.close()
      console.log(
        `PASS mixed tree: ${theme}/${uiZoom}%, paging, long error/retry, nested keyboard, pinned focus, cache reopen, drawer`,
      )
    }
  const footer = await open({
    home: true,
    folder: '/test',
    sidebar: true,
    locale: 'en',
    width: 1280,
    height: 520,
    recentFiles: Array.from({ length: 12 }, (_, i) => `/recent/recent-${i}.md`),
    recentFolders: Array.from({ length: 8 }, (_, i) => `/recent/folder-${i}`),
  })
  await footer.evaluate(() => {
    const file = (name) => ({ path: `/test/${name}`, name, isDirectory: false, children: [] })
    const page = (children) => ({ path: '/test', name: 'test', isDirectory: true, children })
    const test = window.__miloOutlineTest
    test.browse = () => page([file('a.md')])
    test.footerPage = () => page([file('a.md'), file('b.md')])
  })
  await footer.getByRole('button', { name: 'Refresh folder', exact: true }).click()
  await footer.locator('[data-row-count="1"]').waitFor()
  await footer.locator('.file-sidebar__recent summary').click()
  await footer.locator('.file-sidebar__body').evaluate((el) => {
    el.scrollTop = el.scrollHeight
    el.dispatchEvent(new Event('scroll'))
  })
  await settle(footer)
  const recent = footer
    .locator('.file-sidebar__body .file-sidebar__folder-link')
    .filter({ hasText: 'folder-7' })
  assert(await recent.isVisible())
  const recentButton = footer
    .locator('.file-sidebar__recent')
    .getByRole('button', { name: 'folder-7', exact: true })
  assert.equal(await recentButton.getAttribute('title'), await recent.getAttribute('title'))
  const recentTop = await recent.evaluate((el) => el.getBoundingClientRect().top)
  await footer.evaluate(() => {
    const test = window.__miloOutlineTest
    test.browse = () =>
      new Promise((resolve) => {
        test.finishFooter = () => resolve(test.footerPage())
      })
  })
  await footer
    .getByRole('button', { name: 'Refresh folder', exact: true })
    .evaluate((el) => el.click())
  await footer.waitForFunction(() => !!window.__miloOutlineTest.finishFooter)
  await footer.evaluate(() => window.__miloOutlineTest.finishFooter())
  await footer.waitForFunction(() =>
    document.querySelector('[data-row-count="2"][aria-busy="false"]'),
  )
  await settle(footer)
  assert(
    Math.abs((await recent.evaluate((el) => el.getBoundingClientRect().top)) - recentTop) < 2,
    'Recent anchor moved into tree',
  )
  await footer.close()
  console.log('PASS Recent footer anchor through asynchronous directory refresh')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
