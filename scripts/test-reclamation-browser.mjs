// Explicit diagnostic frontend + mocked IPC. Observe natural finalizers only;
// no HeapProfiler, collectGarbage, memory-pressure command, reload or navigation.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, output, errors } from './browserHarness.mjs'
import { focusFirstText } from './focus-first-text.mjs'
const results = []
const page = await open({
  tabs: 20,
  locale: 'en',
  content:
    '# Title\n\nText\n\n```ts\nconst n = 1\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![pixel](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=)',
  instrument: true,
})
async function snapshot(stage) {
  const before = await page.evaluate(() => window.__miloOutlineTest.profiles.length)
  await page.keyboard.press('Meta+Alt+Shift+d')
  const fresh = await page.waitForFunction((from) => {
    const snapshot = window.__miloOutlineTest.profiles
      .slice(from)
      .find((record) => record.kind === 'snapshot' && record.reason === 'manual')
    return snapshot && { snapshot, listeners: window.__miloListenerCounts() }
  }, before)
  const data = await fresh.jsonValue()
  await fresh.dispose()
  assert(data.snapshot, 'requires VITE_MILO_PROFILE=1')
  results.push({ stage, ...data })
  await writeFile(
    `${output}/reclamation.json`,
    JSON.stringify(
      {
        mode: 'diagnostic Chromium; mocked IPC; natural FinalizationRegistry callbacks; no GC requests; absence of finalizers is inconclusive',
        results,
      },
      null,
      2,
    ) + '\n',
  )
}
try {
  for (let cycle = 0; cycle < 3; cycle++) {
    if (cycle) {
      for (let i = 1; i <= 20; i++) {
        await page.evaluate((i) => {
          const t = window.__miloOutlineTest
          const path = `/test/reopen-${i}.md`
          t.setFile(path, '# Title\n\nText\n\n```ts\nconst n = 1\n```')
          t.open(path)
        }, i)
        await page.waitForFunction(
          (i) =>
            document.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-label') ===
            `reopen-${i}.md`,
          i,
        )
      }
    }
    for (let i = 0; i < 20; i++) {
      await page.getByRole('tab').nth(i).click()
      await page
        .locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]')
        .waitFor()
      await focusFirstText(page)
      await page.keyboard.type('X')
      await page.keyboard.press('Meta+z')
    }
    await snapshot(`cycle-${cycle + 1}-visited`)
    assert.equal(results.at(-1).snapshot.counts.resources.editorViews.live, 20)
    const firstTab = page.locator('.document-tab').first()
    for (let i = 0; i < 20; i++) {
      // Inactive tabs reveal their close button on hover.
      await firstTab.hover()
      await firstTab.locator('.document-tab__close').click()
    }
    await page.locator('.document-empty-state').waitFor()
    await snapshot(`cycle-${cycle + 1}-closed`)
    const { tabs, views, sourceViews, watches } = results.at(-1).snapshot.counts
    assert.deepEqual({ tabs, views, sourceViews }, { tabs: 0, views: 0, sourceViews: 0 })
    assert.deepEqual(watches, { directories: 0, subscriptions: 0 })
    assert.equal(results.at(-1).snapshot.counts.resources.editorViews.live, 0)
    for (const kind of ['codeViews', 'imageViews', 'tableViews'])
      assert.equal(results.at(-1).snapshot.counts.resources[kind]?.live ?? 0, 0)
    await page.waitForTimeout(1000)
  }
  const closedAt = Date.now()
  for (const seconds of [30, 60, 120]) {
    await page.waitForTimeout(Math.max(0, closedAt + seconds * 1000 - Date.now()))
    await snapshot(`closed-${seconds}s`)
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS: 3 cycles × 20 visited/edited editors; view/NodeView destruction and natural reclamation observations through 120s',
  )
} finally {
  await page.close()
  await browser.close()
}
