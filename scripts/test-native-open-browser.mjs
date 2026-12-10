// Actual App/session/close UI with synthetic IPC; not native Windows acceptance.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output, settle } from './browserHarness.mjs'

try {
  const page = await open({ content: '# Synthetic native-open boundary' })
  await page.evaluate(() => window.__miloOutlineTest.command('new-document'))
  await page.getByRole('button', { name: '源码', exact: true }).click()
  const source = page.locator('.document-panel:not([hidden]) .source-editor textarea')
  await source.fill('# retain unsaved untitled content')
  const untitledPanel = await page
    .locator('[role="tab"][aria-selected="true"]')
    .getAttribute('aria-controls')
  await page.evaluate(() => window.__miloOutlineTest.requestClose())
  const dialog = page.getByRole('alertdialog')
  await dialog.waitFor()
  await page.evaluate(() => {
    const test = window.__miloOutlineTest
    test.setFile('/test/queued 中文 #%25.md', '# queued synthetic document')
    test.open('/test/queued 中文 #%25.md')
    test.open('/test/queued 中文 #%25.md')
  })
  await settle(page)
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.pendingOpenRequests().length), 2)
  assert.equal(await page.getByRole('tab', { name: 'queued 中文 #%25.md', exact: true }).count(), 0)
  assert.equal(
    await page.evaluate(() => window.__miloOutlineTest.reads.includes('/test/queued 中文 #%25.md')),
    false,
  )
  assert.equal(
    await page.evaluate(() => window.__miloOutlineTest.commands.includes('complete_close')),
    false,
  )
  await page.screenshot({ path: `${output}/native-open-during-close.png` })
  await dialog.getByRole('button', { name: '继续编辑', exact: true }).click()
  const queued = page.getByRole('tab', { name: 'queued 中文 #%25.md', exact: true })
  await queued.waitFor()
  await page.waitForFunction(() => window.__miloOutlineTest.pendingOpenRequests().length === 0)
  assert.equal(await page.getByRole('tab').count(), 3)
  await page.locator(`[role="tab"][aria-controls="${untitledPanel}"]`).click()
  assert.equal(await source.inputValue(), '# retain unsaved untitled content')

  await queued.click()
  await page.getByRole('button', { name: '源码', exact: true }).click()
  await page.evaluate(() => {
    window.__miloOutlineTest.writeError = 'Synthetic write blocked to retain dirty state'
  })
  await source.fill('# retain unsaved named content')
  const readsBefore = await page.evaluate(() => window.__miloOutlineTest.reads.length)
  await page.evaluate(() => {
    const test = window.__miloOutlineTest
    test.setFile(
      '/test/queued 中文 #%25.md',
      '# external disk content must not replace unsaved content',
    )
    test.open('/test/queued 中文 #%25.md')
  })
  await page.waitForFunction(() => window.__miloOutlineTest.pendingOpenRequests().length === 0)
  assert.equal(await source.inputValue(), '# retain unsaved named content')
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.reads.length), readsBefore)
  assert.equal(await page.getByRole('tab').count(), 3)
  assert.deepEqual(errors, [])
  await page.screenshot({ path: `${output}/native-open-dirty-reused.png` })
  await writeFile(
    `${output}/native-open-results.json`,
    JSON.stringify(
      {
        browser: browser.version(),
        pendingDuringClose: 2,
        consumedAfterCancel: true,
        untitledRetained: true,
        dirtyNamedRetained: true,
        readsBefore,
        native: false,
        pageErrors: errors,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(
    'PASS: queued opens wait for close cancellation; duplicate opens retain unsaved tabs without rereading.',
  )
} finally {
  await browser.close()
}
