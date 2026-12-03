// Native textarea history in real browser engines; file IPC is simulated.
import assert from 'node:assert/strict'
import { open, browser, errors } from './browserHarness.mjs'
try {
  const original = '# Alpha\n\nalpha **alpha** ALPHA 中文\n'
  const page = await open({ content: original, locale: 'en', width: 720, uiZoom: 140 })
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  const field = page.locator('.source-editor:not([hidden]) textarea')
  await field.focus()
  await page.keyboard.press('Meta+End')
  await page.keyboard.type(' prior')
  await page.keyboard.press('Meta+f')
  const search = page.locator('.source-find')
  await search.getByRole('textbox', { name: 'Find in document', exact: true }).fill('alpha')
  assert.match(await search.locator('output').innerText(), /\/ 2/)
  await search.getByRole('button', { name: 'Match case', exact: true }).click()
  assert.match(await search.locator('output').innerText(), /\/ 4/)
  await search.getByRole('button', { name: 'Next match', exact: true }).click()
  assert.equal(
    await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
    'Alpha',
  )
  assert.equal(await search.locator('output').innerText(), '1 / 4')
  await page.keyboard.press('Meta+f')
  await search.getByRole('button', { name: 'Previous match', exact: true }).click()
  assert.equal(
    await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
    'ALPHA',
  )
  assert.equal(await search.locator('output').innerText(), '4 / 4')
  await page.keyboard.press('Meta+f')
  await search.getByRole('textbox', { name: 'Find in document', exact: true }).fill('absent')
  assert.equal(await search.locator('output').innerText(), 'No results')

  await page.keyboard.press('Escape')
  assert(await field.evaluate((el) => document.activeElement === el))
  await page.keyboard.press('Meta+z')
  assert.equal(await field.inputValue(), original)
  await field.fill('line\n'.repeat(1000) + 'needle')
  await page.keyboard.press('Meta+f')
  await search.getByRole('textbox', { name: 'Find in document', exact: true }).fill('needle')
  await search.getByRole('button', { name: 'Next match', exact: true }).click()
  assert(
    await field.evaluate((el) => el.scrollTop > 0),
    'Source find should reveal a distant match',
  )
  await page.keyboard.press('Meta+f')
  await search.getByRole('textbox', { name: 'Find in document', exact: true }).fill('line')
  await search.getByRole('button', { name: 'Next match', exact: true }).click()
  assert(await field.evaluate((el) => el.scrollTop < el.clientHeight), 'wrap back to the top')
  await field.fill('wrapped words '.repeat(2000) + 'needle')
  await page.keyboard.press('Meta+f')
  await search.getByRole('textbox', { name: 'Find in document', exact: true }).fill('needle')
  await search.getByRole('button', { name: 'Next match', exact: true }).click()
  assert(await field.evaluate((el) => el.scrollTop > 0), 'reveal a match in a wrapped line')
  await page.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS Source counts/case/no-results, cyclic selection, native history and focus at narrow/140% (simulated IPC)',
  )
} finally {
  await browser.close()
}
