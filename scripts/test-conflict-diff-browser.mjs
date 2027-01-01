import assert from 'node:assert/strict'
import { open, browser, errors, output } from './browserHarness.mjs'
const lines = Array.from({ length: 160 }, (_, i) => `line ${i}`)
const original = lines.join('\n') + '\n'
const disk = [...lines]
disk[4] = 'disk first change'
disk[140] = 'disk second change'
try {
  const page = await open({ content: original, locale: 'en', width: 1000, height: 700 })
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  const field = page.locator('.source-editor:not([hidden]) textarea')
  await page.evaluate(() => {
    window.__miloOutlineTest.writeError = 'Conflict fixture: preserve disk'
  })
  await field.focus()
  await page.keyboard.insertText('local edit ')
  const local = await field.inputValue()
  await page.evaluate(
    (content) => window.__miloOutlineTest.setFile('/test/outline-long.md', content),
    disk.join('\n') + '\n',
  )
  await page.keyboard.press('Meta+s')
  await page.locator('.document-conflict').waitFor()
  // Playwright click() auto-scrolls and can hide a warning below the viewport.
  const geometry = await page.locator('.document-conflict').evaluate((alert) => ({
    top: alert.getBoundingClientRect().top,
    stageBottom: document.querySelector('.document-stage').getBoundingClientRect().bottom,
    actions: Array.from(alert.querySelectorAll('button'), (button) => {
      const rect = button.getBoundingClientRect()
      return button.contains(
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
      )
    }),
  }))
  assert(geometry.top >= geometry.stageBottom)
  assert.deepEqual(geometry.actions, [true, true, true, true])
  await page.getByRole('button', { name: 'View differences', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'View differences' })
  const left = page.getByLabel('Current editing snapshot')
  const right = page.getByLabel('Latest disk version')
  await right.getByText('disk second change', { exact: false }).waitFor()
  assert.equal(await left.locator('.conflict-diff__change').count(), 3)
  assert.equal(await left.locator('.conflict-diff__number').first().innerText(), '1')
  assert((await left.getByRole('button', { name: /Expand/ }).count()) > 0)
  await page.getByRole('button', { name: 'Next difference', exact: true }).click()
  await page.getByRole('button', { name: 'Next difference', exact: true }).click()
  assert.equal(await page.locator('.conflict-diff__navigation span').innerText(), '2 / 3')
  await page.getByRole('button', { name: 'Previous difference', exact: true }).click()
  assert.equal(await page.locator('.conflict-diff__navigation span').innerText(), '1 / 3')
  await left
    .getByRole('button', { name: /Expand/ })
    .first()
    .click()
  const collapse = left.getByRole('button', { name: 'Collapse unchanged lines' }).first()
  await collapse.focus()
  const before = await dialog.evaluate((el) => {
    el.scrollTop = 100
    window.__diffLine = el.querySelector('.conflict-diff__line')
    return el.scrollTop
  })
  await page.waitForTimeout(2300) // One real automatic refresh, not a synthetic rerender.
  assert.equal(await dialog.evaluate((el) => el.scrollTop), before)
  assert.equal(
    await dialog.evaluate((el) => el.querySelector('.conflict-diff__line') === window.__diffLine),
    true,
  )
  assert.equal(await collapse.evaluate((el) => document.activeElement === el), true)
  assert((await left.getByRole('button', { name: 'Collapse unchanged lines' }).count()) > 0)
  await page.screenshot({ path: `${output}/multiple-differences.png` })
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await field.inputValue(), local)
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), 0)
  await field.focus()
  await page.keyboard.press('Meta+z')
  assert.equal(await field.inputValue(), original)
  await page.keyboard.press('Meta+Shift+z')
  assert.equal(await field.inputValue(), local)
  await page.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS multiple line hunks/numbers/navigation, folding, automatic-refresh DOM/scroll/focus, read-only Source/undo/redo (native IPC simulated)',
  )
} finally {
  await browser.close()
}
