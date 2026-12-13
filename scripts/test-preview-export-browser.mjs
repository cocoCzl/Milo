import assert from 'node:assert/strict'
import { open, browser, output, errors } from './browserHarness.mjs'
const content =
  '# Diagrams\n\n```mermaid\nflowchart LR\nA[Start] --> B[End]\n```\n\n```mermaid\ninvalid diagram syntax\n```\n'
try {
  for (const theme of ['light', 'dark', 'warm']) {
    const page = await open({ content, locale: 'en', theme, width: 720, uiZoom: 140 })
    assert.equal(await page.locator('.mermaid-preview iframe').count(), 0)
    assert.equal(
      await page.evaluate(
        () =>
          performance
            .getEntriesByType('resource')
            .filter((e) => /\/mermaid(?:\.core|-|\.js)/.test(e.name)).length,
      ),
      0,
    )
    await page.getByRole('button', { name: 'Read', exact: true }).click()
    await page.locator('.mermaid-preview iframe').waitFor()
    assert.equal(await page.locator('.mermaid-preview iframe').getAttribute('sandbox'), '')
    await page.frameLocator('.mermaid-preview iframe').locator('svg').waitFor()
    const diagramFits = await page
      .frameLocator('.mermaid-preview iframe')
      .locator('svg')
      .evaluate((svg) => {
        const box = svg.viewBox.baseVal,
          content = svg.querySelector(':scope > g').getBBox()
        return (
          content.x >= box.x &&
          content.y >= box.y &&
          content.x + content.width <= box.x + box.width &&
          content.y + content.height <= box.y + box.height
        )
      })
    assert(diagramFits, `Read Mermaid is clipped in ${theme}`)
    await page.locator('.mermaid-preview [role=status]').filter({ hasText: 'Mermaid:' }).waitFor()
    assert.equal(await page.locator('.code-block-card[data-mermaid=ready]').count(), 1)
    await page.screenshot({ path: `${output}/mermaid-${theme}.png` })
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    assert.equal(await page.locator('.mermaid-preview iframe:visible').count(), 0)
    await page.getByRole('button', { name: 'Source', exact: true }).click()
    assert.equal(await page.locator('.source-editor:not([hidden]) textarea').inputValue(), content)
    assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), 0)
    await page.close()
  }
  const page = await open({
    content:
      '# Export\n\n**bold**\n\n```mermaid\nflowchart LR; A-->B\n```\n\n[relative](./installation.md)',
    locale: 'en',
    width: 720,
    height: 520,
    uiZoom: 140,
  })
  await page.evaluate(() => {
    window.__miloOutlineTest.savePath = '/test/export.html'
  })
  const editor = page.locator('.document-panel:not([hidden]) .ProseMirror')
  const original = await editor.innerText()
  await editor.focus()
  await page.keyboard.insertText('earlier ')
  const beforeEdit = await editor.innerText()
  // Keep an earlier, non-adjacent history entry. Each insertText is one native
  // input operation; keyboard.type emits separate character events that can
  // cross the editor's existing history grouping interval on a busy CI runner.
  await page.keyboard.press('Meta+ArrowRight')
  await page.keyboard.insertText(' LIVE marker')
  assert.equal(await editor.locator('h1').innerText(), 'earlier Export LIVE marker')
  const afterEdit = await editor.innerText()
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page
    .getByRole('menuitem', { name: 'Export current document as HTML…', exact: true })
    .click()
  await page
    .getByRole('button', {
      name: 'Continue export, converting these links to plain text',
      exact: true,
    })
    .click()
  await page.waitForFunction(() => window.__miloOutlineTest.exports.length === 1)
  const html = await page.evaluate(() => window.__miloOutlineTest.exports[0].html)
  assert(html.includes('<svg'))
  assert(html.includes('<strong>bold</strong>'))
  assert(html.includes('@page'))
  assert(html.includes('LIVE '), 'export must include the latest unpublished editing model')
  await editor.focus()
  await page.keyboard.press('Meta+z')
  assert.equal(await editor.innerText(), beforeEdit, 'export must preserve undo history')
  await page.keyboard.press('Meta+z')
  assert.equal(await editor.innerText(), original, 'export must retain earlier history too')
  await page.keyboard.press('Meta+Shift+z')
  assert.equal(await editor.innerText(), beforeEdit, 'redo earlier edit after export')
  await page.keyboard.press('Meta+Shift+z')
  assert.equal(await editor.innerText(), afterEdit, 'complete redo after export')
  const { writeFile } = await import('node:fs/promises')
  await writeFile(`${output}/export.html`, html)
  await page.locator('.document-panel:not([hidden]) .ProseMirror').focus()
  await page.keyboard.type('local edit')
  await page.evaluate(() =>
    window.__miloOutlineTest.setFile('/test/outline-long.md', '# Disk new\n'),
  )
  await page.keyboard.press('Meta+s')
  await page.locator('.document-conflict').waitFor()
  const before = await page.evaluate(() => window.__miloOutlineTest.writes.length)
  await page.getByRole('button', { name: 'View differences', exact: true }).click()
  await page.getByRole('dialog', { name: 'View differences' }).waitFor()
  await page.getByLabel('Latest disk version').getByText('# Disk new').waitFor()
  await page.screenshot({ path: `${output}/conflict-diff.png` })
  await page.evaluate(() =>
    window.__miloOutlineTest.setFile('/test/outline-long.md', '# Disk newer\n'),
  )
  await page.getByRole('button', { name: 'Refresh comparison', exact: true }).click()
  await page.getByLabel('Latest disk version').getByText('# Disk newer').waitFor()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), before)
  await page.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS Mermaid Read/Edit/themes/error/sandbox/source preservation; real HTML renderer; read-only conflict refresh (IPC simulated)',
  )
} finally {
  await browser.close()
}
