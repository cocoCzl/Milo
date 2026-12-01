// Ordinary App build + deterministic IPC failures; not native/real IME evidence.
import assert from 'node:assert/strict'
import { open, browser, errors, settle } from './browserHarness.mjs'
import { focusFirstText } from './focus-first-text.mjs'

try {
  // The first dirty timer can fire before the 2 s publication ceiling.
  // It must leave the 350 ms quiet deadline alive and eventually save latest.
  const continuous = await open({ content: 'Continuous body\n', locale: 'en' })
  await focusFirstText(continuous)
  await continuous.keyboard.type('zCONTINUOUSprobez', { delay: 80 })
  assert.equal(await continuous.evaluate(() => window.__miloOutlineTest.writes.length), 0)
  await continuous.waitForFunction(() =>
    window.__miloOutlineTest.writes.at(-1)?.markdown.includes('zCONTINUOUSprobez'),
  )
  const continuousSaved = await continuous.evaluate(
    () => window.__miloOutlineTest.writes.at(-1).markdown,
  )
  await continuous.getByRole('button', { name: 'Source', exact: true }).click()
  assert.equal(
    await continuous.locator('.source-editor:not([hidden]) textarea').inputValue(),
    continuousSaved,
  )
  await continuous.close()

  const page = await open({ content: '# Original\n\nBody text\n', locale: 'en' })
  await focusFirstText(page)
  await page.keyboard.press('Meta+ArrowLeft')
  await page.keyboard.type('zSAVEDprobez')
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() => window.__miloOutlineTest.writes.length === 1)
  const saved = await page.evaluate(() => window.__miloOutlineTest.writes[0].markdown)
  // Establish the original -> cached edited redo path first.
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() => window.__miloOutlineTest.writes.length === 2)
  await page.keyboard.press('Meta+Shift+z')
  await page.evaluate(() => {
    const test = window.__miloOutlineTest
    const invoke = window.__TAURI_INTERNALS__.invoke
    window.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (test.holdWrite && cmd.startsWith('write_markdown_document')) {
        test.holdWrite = false
        return new Promise((resolve) => {
          test.releaseWrite = async () => {
            resolve(await invoke(cmd, args))
            test.releaseWrite = null
          }
        })
      }
      return invoke(cmd, args)
    }
    test.holdWrite = true
  })
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() => !!window.__miloOutlineTest.releaseWrite)
  await focusFirstText(page)
  await page.keyboard.press('Meta+ArrowLeft')
  await page.keyboard.type('zLATERprobez')
  await page.evaluate(() => window.__miloOutlineTest.releaseWrite())
  await page.waitForFunction(() => window.__miloOutlineTest.writes.length === 3)
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes[2].markdown), saved)
  await page.waitForFunction(
    () => document.querySelector('.document-tab__dirty')?.textContent === '•',
  )
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() => window.__miloOutlineTest.writes.length === 4)
  const latest = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown)
  assert(latest.includes('zSAVEDprobez') && latest.includes('zLATERprobez'))
  await page.waitForFunction(
    () => document.querySelector('.document-tab__dirty')?.textContent === '',
  )
  await page.evaluate(() => {
    window.__miloOutlineTest.writeError = 'Synthetic save denied'
  })
  await focusFirstText(page)
  await page.keyboard.press('Meta+ArrowLeft')
  await page.keyboard.type('zRETRYprobez')
  await page.keyboard.press('Meta+s')
  await page.getByRole('alert').filter({ hasText: 'Synthetic save denied' }).waitFor()
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), 4)
  assert.equal(await page.locator('.document-tab__dirty').innerText(), '•')
  await page.evaluate(() => {
    window.__miloOutlineTest.writeError = false
  })
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await page.waitForFunction(() => window.__miloOutlineTest.writes.length === 5)
  const retried = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown)
  assert(retried.includes('zRETRYprobez') && retried.includes('zLATERprobez'), retried)
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  const source = page.locator('.source-editor:not([hidden]) textarea')
  await source.fill(retried + '\nSource boundary\n')
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page
    .locator('.document-view-host:not([hidden]) .milkdown-editor[aria-busy="false"]')
    .waitFor()
  await focusFirstText(page)
  await page.keyboard.press('Meta+ArrowLeft')
  await page.keyboard.type('zNEWOWNERprobez')
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() =>
    window.__miloOutlineTest.writes.at(-1)?.markdown.includes('zNEWOWNERprobez'),
  )
  const afterSource = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown)
  assert(afterSource.includes('Source boundary') && afterSource.includes('zRETRYprobez'))
  const writeCount = await page.evaluate(() => window.__miloOutlineTest.writes.length)
  await page.evaluate(() =>
    window.__miloOutlineTest.setFile('/test/outline-long.md', '# External changed\n'),
  )
  await focusFirstText(page)
  await page.keyboard.press('Meta+ArrowLeft')
  await page.keyboard.type('zLOCALCONFLICTprobez')
  await page.keyboard.press('Meta+s')
  await page.locator('.document-conflict').waitFor()
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), writeCount)
  await page
    .locator('.document-conflict')
    .getByRole('button', { name: 'Reload file', exact: true })
    .click()
  await page.locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]').waitFor()
  await settle(page)
  assert.equal(
    await page.locator('.document-panel:not([hidden]) .ProseMirror').innerText(),
    'External changed',
  )
  await page.locator('.document-panel:not([hidden]) .ProseMirror h1').click()
  await page.keyboard.type('zRELOADEDprobez')
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(() =>
    window.__miloOutlineTest.writes.at(-1)?.markdown.includes('zRELOADEDprobez'),
  )
  const reopenedText = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown)
  assert(
    !reopenedText.includes('zLOCALCONFLICTprobez') && !reopenedText.includes('zNEWOWNERprobez'),
  )
  await page.close()
  const reopened = await open({ content: reopenedText, locale: 'en' })
  await reopened.getByRole('button', { name: 'Source', exact: true }).click()
  assert.equal(
    await reopened.locator('.source-editor:not([hidden]) textarea').inputValue(),
    reopenedText,
  )
  await reopened.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS deferred autosave eventually publishes/saves latest, cached redo save, edit during write stays dirty/latest save, failed-save retry, changed Source/remount, external conflict/reload and saved-file reopen (simulated IPC)',
  )
} finally {
  await browser.close()
}
