// Diagnostic DEVELOPMENT browser: React committed prop identities and accumulated directory rows.
// This complements ordinary production/native measurements, not a memory budget sign-off.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, output, errors } from './browserHarness.mjs'
const results = []
try {
  const page = await open({ tabs: 5, content: '# Title\n\nText', locale: 'en', instrument: true })
  for (let i = 0; i < 5; i++) {
    await page.getByRole('tab').nth(i).click()
    await page
      .locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]')
      .waitFor()
  }
  await page.getByRole('tab').first().click()
  await page.locator('.document-panel:not([hidden]) .ProseMirror p').click()
  await page.waitForTimeout(100)
  await page.evaluate(() => {
    window.__miloPanelCommits = []
  })
  await page.keyboard.type('X')
  await page.waitForTimeout(650)
  const renders = await page.evaluate(() => ({
    activeId: Number(
      document.querySelector('.document-panel:not([hidden])').id.replace('document-panel-', ''),
    ),
    commits: window.__miloPanelCommits,
  }))
  assert(renders.commits.length > 0, 'React probe must see committed prop updates')
  results.push({ scenario: 'five visited tabs, one edit and publication', ...renders })
  await page.close()
  for (const count of process.env.MILO_RENDER_ONLY ? [] : [1000, 10000]) {
    const p = await open({ home: true, sidebar: true, folder: '/test', locale: 'en' })
    await p.evaluate((count) => {
      window.__miloOutlineTest.browse = async ({ path, offset = 0 }) => ({
        path,
        name: 'test',
        isDirectory: true,
        snapshotId: 'audit',
        children: Array.from({ length: Math.min(200, count - offset) }, (_, i) => ({
          path: `/test/file-${offset + i}.md`,
          name: `file-${offset + i}.md`,
          isDirectory: false,
          children: [],
        })),
        nextOffset: offset + 200 < count ? offset + 200 : null,
      })
    }, count)
    const start = performance.now()
    await p.getByRole('button', { name: 'Refresh folder', exact: true }).click()
    await p.locator('.file-sidebar__file').first().waitFor()
    for (let i = 200; i < count; i += 200)
      await p.getByRole('button', { name: 'Load more…', exact: true }).click()
    const loadedMs = performance.now() - start
    const measured = await p.evaluate(async () => {
      const body = document.querySelector('.file-sidebar__body')
      const start = performance.now()
      for (let i = 0; i < 60; i++) {
        body.scrollTop = (body.scrollHeight * i) / 59
        body.dispatchEvent(new Event('scroll'))
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      return {
        scrollAndFramesMs: performance.now() - start,
        rows: document.querySelectorAll('.file-sidebar__file').length,
        elements: document.querySelector('.file-sidebar').querySelectorAll('*').length,
      }
    })
    results.push({ scenario: 'directory', count, loadedMs, ...measured })
    await p.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/sidebar-renders.json`,
    JSON.stringify(
      { mode: 'Vite development, simulated IPC, Chromium; one diagnostic sample', results },
      null,
      2,
    ) + '\n',
  )
  console.log(results)
} finally {
  await browser.close()
}
