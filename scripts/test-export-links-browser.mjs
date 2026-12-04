import assert from 'node:assert/strict'
import { open, browser, errors } from './browserHarness.mjs'
const content =
  '# Normal title\n\n# 模块划分\n\n# 模块划分\n\n[normal](#normal-title) [中文](#%E6%A8%A1%E5%9D%97%E5%88%92%E5%88%86) [duplicate](#%E6%A8%A1%E5%9D%97%E5%88%92%E5%88%86-%232)\n\n[安装](./installation.md) [架构](../docs/architecture.md#模块划分)\n'
try {
  for (const format of ['html', 'pdf']) {
    const page = await open({ content, locale: 'en' })
    await page.getByRole('button', { name: 'Source', exact: true }).click()
    const field = page.locator('.source-editor:not([hidden]) textarea')
    const startExport = async () => {
      await page.getByRole('button', { name: 'More actions', exact: true }).click()
      await page
        .getByRole('menuitem', {
          name:
            format === 'html'
              ? 'Export current document as HTML…'
              : 'Print current document / Save as PDF…',
          exact: true,
        })
        .click()
      await page.getByRole('dialog', { name: 'Relative links cannot be retained' }).waitFor()
    }
    await page.evaluate(() => {
      window.__miloOutlineTest.savePath = '/test/export.html'
    })
    await startExport()
    assert.equal(await page.locator('.export-link-confirmation li').count(), 2)
    await page.getByText('2 relative links will become plain text', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(await field.inputValue(), content)
    assert.deepEqual(
      await page.evaluate(() => ({
        writes: window.__miloOutlineTest.writes.length,
        exports: window.__miloOutlineTest.exports.length,
        prints: window.__miloOutlineTest.printRequests.length,
      })),
      { writes: 0, exports: 0, prints: 0 },
    )
    await startExport()
    // A live publication during confirmation must not replace the captured source.
    await field.evaluate((field) => {
      field.value = '# Newer live source\n'
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await page
      .getByRole('button', {
        name: 'Continue export, converting these links to plain text',
        exact: true,
      })
      .click()
    await page.waitForFunction(
      (format) =>
        (format === 'html'
          ? window.__miloOutlineTest.exports
          : window.__miloOutlineTest.printRequests
        ).length === 1,
      format,
    )
    const html = await page.evaluate(
      (format) =>
        (format === 'html'
          ? window.__miloOutlineTest.exports
          : window.__miloOutlineTest.printRequests)[0].html,
      format,
    )
    assert(!html.includes('Newer live source'))
    assert.equal(await field.inputValue(), '# Newer live source\n')
    const exported = await browser.newPage()
    await exported.setContent(html)
    assert.equal(await exported.locator('a[href="./installation.md"]').count(), 0)
    assert.equal(await exported.locator('a:not([href])').count(), 2)
    const targets = await exported
      .locator('a[href^="#"]')
      .evaluateAll((links) =>
        links.map(
          (link) =>
            !!document.getElementById(decodeURIComponent(link.getAttribute('href').slice(1))),
        ),
      )
    assert.deepEqual(targets, [true, true, true])
    await exported.locator('a[href^="#"]').nth(2).click()
    assert((await exported.evaluate(() => location.hash)).includes('%232'))
    await exported.close()
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS HTML/PDF explicit link confirmation/cancel, immutable snapshot, unique/encoded anchors (native IPC simulated)',
  )
} finally {
  await browser.close()
}
