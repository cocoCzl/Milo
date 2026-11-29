import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output } from './browserHarness.mjs'
import { focusFirstText } from './focus-first-text.mjs'
let page
try {
  const original = '```ts\nconst n = 1\n```'
  page = await open({ content: original, locale: 'en' })
  const header = page.locator('.code-block-card__header')
  const label = page.locator('.code-block-card__label')
  const pre = page.locator('.code-block-card__content')
  assert.equal(await header.evaluate((element) => element.isContentEditable), false)
  assert.equal(await pre.evaluate((element) => element.isContentEditable), true)
  await focusFirstText(page, true)
  await page.keyboard.press('Meta+ArrowUp')
  await page.keyboard.type('z')
  assert.equal(await label.textContent(), 'Code block')
  const entered = await pre.textContent()
  // Headless Chromium does not implement macOS Cmd+Up's document-start
  // movement. Both engines must keep the input in authored code; WKWebView's
  // engine additionally verifies the exact native navigation result.
  assert.equal(entered.replace('z', ''), 'const n = 1')
  if (process.env.MILO_BROWSER === 'webkit') assert.equal(entered, 'zconst n = 1')
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(
    (text) => window.__miloOutlineTest.writes.at(-1)?.markdown === '```ts\n' + text + '\n```\n',
    entered,
  )
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(
    () => window.__miloOutlineTest.writes.at(-1)?.markdown === '```ts\nconst n = 1\n```',
  )
  await page.getByRole('button', { name: 'Code block language: TypeScript', exact: true }).click()
  await page.getByRole('option', { name: 'JavaScript', exact: true }).click()
  assert.equal(await pre.textContent(), 'const n = 1')
  await focusFirstText(page, true)
  await page.keyboard.press('Meta+z')
  await page.getByRole('button', { name: 'Code block language: TypeScript', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/code-header.json`,
    JSON.stringify(
      {
        browser: process.env.MILO_BROWSER ?? 'chromium',
        nativeIPC: false,
        ordinaryFrontend: true,
        passed: [
          'noneditable header/editable content',
          'Cmd+Up input enters model',
          'save and exact undo',
          'language command and undo',
        ],
      },
      null,
      2,
    ),
  )
  console.log(
    'PASS: code header editing boundary, native browser navigation/input, model save/undo and language command',
  )
} finally {
  await page?.close()
  await browser.close()
}
