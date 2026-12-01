// Real App/editor/native browser history, isolated in-memory IPC. Not AppKit,
// real disk or human IME acceptance. No product-history rules are overridden.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { open, browser, output, errors } from './browserHarness.mjs'

const content = '# alpha\n\nalpha **alpha** [alpha](https://example.org)\n\nalpha tail\n'
const results = []
const hash = (text) => createHash('sha256').update(text).digest('hex')
const editor = (page) => page.locator('.document-panel:not([hidden]) .ProseMirror')
const source = (page) => page.locator('.document-panel:not([hidden]) .source-editor textarea')
const save = async (page, expected) => {
  const count = await page.evaluate(() => window.__miloOutlineTest.writes.length)
  await page.keyboard.press('Meta+s')
  await page.waitForFunction(
    ({ count, expected }) => {
      const writes = window.__miloOutlineTest.writes
      return writes.length > count && writes.at(-1).markdown === expected
    },
    { count, expected },
  )
}
const mode = async (page, name) => {
  await page.getByRole('button', { name, exact: true }).click()
  if (name === 'Source') await source(page).waitFor()
  else
    await page
      .locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]')
      .waitFor()
}
try {
  for (const all of [false, true]) {
    const page = await open({ content, locale: 'en', tabs: 2 })
    await page.keyboard.press('Meta+f')
    const query = page.getByRole('textbox', { name: 'Find in document', exact: true })
    await query.fill('alpha')
    await page.locator('.document-find output').filter({ hasText: '1 / 5' }).waitFor()
    await page.getByRole('textbox', { name: 'Replace', exact: true }).fill('omega')
    await page.getByRole('button', { name: all ? 'Replace all' : 'Replace', exact: true }).click()
    const expected = all ? content.replaceAll('alpha', 'omega') : content.replace('alpha', 'omega')
    await page.waitForFunction((all) => {
      const pm = document.querySelector('.document-panel:not([hidden]) .ProseMirror')
      return (
        pm.querySelector('h1').textContent === 'omega' &&
        (!all || pm.querySelector('p strong').textContent === 'omega')
      )
    }, all)
    await query.focus()
    await page.keyboard.press('Meta+a')
    await page.keyboard.type('independent query')
    await page.keyboard.press('Meta+z')
    assert.equal(
      await editor(page).locator('h1').innerText(),
      'omega',
      'field undo must not undo the document',
    )
    // No observation or deliberate wait between the close and history chord.
    await page.keyboard.press('Escape')
    await save(page, expected)
    await mode(page, 'Read')
    await mode(page, 'Edit')
    await mode(page, 'Source')
    assert.equal(await source(page).inputValue(), expected)
    assert.equal(await page.getByRole('button', { name: 'Replace all', exact: true }).count(), 0)
    await mode(page, 'Edit') // Unchanged Source must retain visual history.
    await page.getByRole('tab', { name: 'tab-2.md', exact: true }).click()
    await page
      .locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]')
      .waitFor()
    await page.getByRole('tab', { name: 'outline-long.md', exact: true }).click()
    // Reopen the bar and exercise Esc -> Undo -> Save with sequential keys.
    await page.keyboard.press('Meta+f')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+z')
    await save(page, content)
    assert.equal(await editor(page).locator('strong').innerText(), 'alpha')
    assert.equal(await editor(page).locator('a').getAttribute('href'), 'https://example.org')
    await page.keyboard.press('Meta+Shift+z')
    await save(page, expected)
    // Independent page reads the actual mock-file bytes, not the previous DOM.
    const saved = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown)
    const reopened = await open({ content: saved, locale: 'en' })
    await mode(reopened, 'Source')
    assert.equal(await source(reopened).inputValue(), expected)
    await reopened.close()
    results.push({
      case: all ? 'visual-all' : 'visual-single',
      original: hash(content),
      replaced: hash(expected),
      restoredMarksAndLink: true,
      fieldUndoIsolated: true,
      unchangedModesAndTabHistory: true,
      savedUndoRedoReopen: true,
    })
    await page.close()
  }
  const page = await open({ content, locale: 'en', tabs: 2 })
  await mode(page, 'Source')
  await page.keyboard.press('Meta+f')
  const query = page.locator('.source-find input')
  await query.fill('alpha')
  assert.equal(await page.getByRole('button', { name: 'Replace all', exact: true }).count(), 0)
  await page.keyboard.press('Enter') // Existing Source find selects a raw match.
  assert.equal(
    await source(page).evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
    'alpha',
  )
  await page.keyboard.type('omega') // Manual replacement, not a new Source command.
  const expected = content.replace('alpha', 'omega')
  assert.equal(await source(page).inputValue(), expected)
  await save(page, expected)
  await page.getByRole('tab', { name: 'tab-2.md', exact: true }).click()
  await page.locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]').waitFor()
  await page.getByRole('tab', { name: 'outline-long.md', exact: true }).click()
  await source(page).waitFor()
  await page.keyboard.press('Meta+z')
  await save(page, content)
  await page.keyboard.press('Meta+Shift+z')
  await save(page, expected)
  await mode(page, 'Edit') // An actual Source edit intentionally starts a new visual history.
  await page.keyboard.press('Meta+z')
  assert.equal(await editor(page).locator('h1').innerText(), 'omega')
  await mode(page, 'Source')
  assert.equal(await source(page).inputValue(), expected)
  // External reload has an existing document-generation owner. Freezing the
  // textarea seed must not leave the retired source value in the new owner.
  await page.keyboard.type('local edit')
  const external = '# External snapshot\n\nNew body\n'
  await page.evaluate(
    (text) => window.__miloOutlineTest.setFile('/test/outline-long.md', text),
    external,
  )
  await page.keyboard.press('Meta+s')
  await page.locator('.document-conflict').waitFor()
  await page.getByRole('button', { name: 'Reload file', exact: true }).click()
  await source(page).waitFor()
  await page.waitForFunction(
    (text) =>
      document.querySelector('.document-panel:not([hidden]) .source-editor textarea')?.value ===
      text,
    external,
  )
  results.push({
    case: 'source-find-manual-replace',
    sourceReplaceAll: 'not offered',
    nativeBrowserUndoRedoAndSave: true,
    tabHistory: true,
    changedSourceVisualBoundary: true,
    sourceReloadGeneration: true,
    saved: hash(expected),
  })
  await page.close()
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/find-history.json`,
    JSON.stringify({ engine: browser.version(), nativeDisk: false, cases: results }, null, 2) +
      '\n',
  )
  console.log(
    'PASS visual single/all field-focus/Esc/history/marks/save/reopen, unchanged mode/tab history and Source manual replacement/native browser undo (simulated IPC)',
  )
} finally {
  await browser.close()
}
