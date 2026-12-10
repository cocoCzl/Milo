// Browser keyboard input + real App; native IPC remains mocked. Not OS acceptance.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output, settle } from './browserHarness.mjs'
const results = []
try {
  for (const [platform, modifier, quick, focus] of [
    ['MacIntel', 'Meta', '⌘P', '⇧⌘F'],
    ['Win32', 'Control', 'Ctrl+P', 'Ctrl+Shift+F'],
  ]) {
    const page = await open({
      platform,
      locale: 'en',
      folder: '/test',
      sidebar: true,
      content: '# Synthetic shortcuts\n\nRetain this text.\n',
    })
    await page.locator('.milkdown-editor[aria-busy="false"]').waitFor()
    const quickButton = page.getByRole('button', { name: 'Quick open', exact: true })
    assert.equal(await quickButton.locator('kbd').innerText(), quick)
    assert.equal(await quickButton.getAttribute('aria-keyshortcuts'), `${modifier}+P`)
    await page.keyboard.press(`${modifier}+p`)
    await page.getByRole('dialog', { name: 'Quick open' }).waitFor()
    assert.equal(await page.getByRole('dialog').count(), 1)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Source', exact: true }).click()
    await page.locator('.source-editor textarea').waitFor()
    const source = page.locator('.source-editor textarea')
    const original = await source.inputValue()
    await source.focus()
    await page.keyboard.press(`${modifier}+Shift+f`)
    await page.locator('.app-shell--focus-mode').waitFor()
    assert.equal(
      await page.locator('.source-find').count(),
      0,
      'Focus Mode must not also invoke Source Find',
    )
    await page.keyboard.press(`${modifier}+Shift+f`)
    await page.locator('.app-shell--focus-mode').waitFor({ state: 'detached' })
    await page.keyboard.press(`${modifier}+f`)
    await page.locator('.source-find input').waitFor()
    await page.locator('.source-find input').press('Escape')
    await page.getByRole('button', { name: 'More actions', exact: true }).click()
    const focusItem = page.getByRole('menuitem', { name: 'Enter focus mode', exact: true })
    assert((await focusItem.innerText()).includes(focus))
    assert.equal(await focusItem.getAttribute('aria-keyshortcuts'), `${modifier}+Shift+F`)
    await page.getByRole('menuitem', { name: 'Settings…', exact: true }).click()
    await page.getByRole('dialog', { name: 'Preferences' }).waitFor()
    await page.keyboard.press(`${modifier}+Shift+f`)
    await page.evaluate(() => window.__miloOutlineTest.command('toggle-focus-mode'))
    await settle(page)
    assert.equal(await page.locator('.app-shell--focus-mode').count(), 0)
    assert.equal(await page.getByRole('dialog').count(), 1)
    assert.equal(await source.inputValue(), original)
    await page.screenshot({ path: `${output}/shortcuts-${platform}.png` })
    results.push({
      platform,
      display: quick,
      browserKeys: modifier,
      sourceFocusFindSeparated: true,
      modalProtected: true,
      documentRetained: true,
      scope: 'browser keyboard + simulated native IPC',
    })
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(`${output}/shortcuts.json`, JSON.stringify(results, null, 2))
  console.log(
    'PASS: macOS/Windows shortcut display, accessible keys, Source Find vs Focus Mode and modal protection (browser with simulated IPC).',
  )
} finally {
  await browser.close()
}
