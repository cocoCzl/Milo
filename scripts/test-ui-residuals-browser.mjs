// Functional layout checks only; native system PDFs are verified separately.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, output, errors, settle } from './browserHarness.mjs'

const content =
  '# Top 标题\n\nOpening paragraph.\n\n' +
  Array.from({ length: 24 }, (_, i) => `## Section ${i} 标题\n\nParagraph ${i}.\n\n`).join('')
const results = []
try {
  for (const [width, height, uiZoom, docZoom] of [
    [720, 520, 90, 160],
    [720, 520, 100, 100],
    [720, 520, 140, 100],
    [720, 520, 140, 160],
    [1280, 820, 100, 100],
    [1280, 820, 140, 160],
  ]) {
    const page = await open({ content, locale: 'en', width, height, uiZoom, docZoom })
    const editor = page.locator('.ProseMirror')
    await page.locator('.milkdown-editor[aria-busy=false]').waitFor()
    const owner = await editor.elementHandle()
    const original = await editor.innerText()
    await editor.locator('h1').click()
    await page.keyboard.press('Meta+ArrowLeft')
    await page.keyboard.insertText('EDIT ')
    const edited = await editor.innerText()
    const selection = await page.evaluate(() => {
      const s = getSelection()
      return { text: s.anchorNode.textContent, anchor: s.anchorOffset, focus: s.focusOffset }
    })
    await page.evaluate(() => window.__miloOutlineTest.command('toggle-focus-mode'))
    const exit = page.getByRole('button', { name: 'Exit focus mode · Esc', exact: true })
    await exit.waitFor()
    assert.deepEqual(
      await page.evaluate(() => {
        const s = getSelection()
        return { text: s.anchorNode.textContent, anchor: s.anchorOffset, focus: s.focusOffset }
      }),
      selection,
      'entering focus mode must retain the editor selection',
    )
    const geometry = []
    for (const index of [0, 2, 9]) {
      await page.locator('.document-stage').evaluate((stage, index) => {
        const heading = stage.querySelectorAll('h1,h2')[index]
        // Move a title to the very top, where the old fixed button covered it.
        stage.scrollTop += heading.getBoundingClientRect().top - stage.getBoundingClientRect().top
      }, index)
      await settle(page)
      const b = await exit.boundingBox()
      const stage = await page.locator('.document-stage').boundingBox()
      const outline = await page.locator('.focus-mode-outline-trigger').boundingBox()
      assert(b.y >= 0 && b.x >= 0 && b.x + b.width <= width)
      assert(b.y + b.height <= stage.y, 'exit control stays outside the scroll viewport')
      assert(outline.y + outline.height <= stage.y, 'outline control stays outside too')
      const heading = await editor.locator('h1,h2').nth(index).boundingBox()
      assert(heading.y >= stage.y - 1 && heading.y < stage.y + stage.height)
      geometry.push({ index, exit: b, stage, heading })
    }
    await page.screenshot({ path: `${output}/focus-${width}-${uiZoom}-${docZoom}.png` })
    await editor.focus()
    // macOS WebKit uses Option-Tab to include every control in traversal.
    const previousControl = process.env.MILO_BROWSER === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab'
    await page.keyboard.press(previousControl)
    assert(
      await page
        .locator('.focus-mode-outline-trigger')
        .evaluate((el) => el === document.activeElement),
    )
    await page.keyboard.press(previousControl)
    assert(
      await exit.evaluate((el) => el === document.activeElement),
      'exit stays in the tab order',
    )
    await page.keyboard.press('Enter')
    await exit.waitFor({ state: 'hidden' })
    assert(await owner.evaluate((el) => el === document.querySelector('.ProseMirror')))
    await editor.focus()
    await page.keyboard.press('Meta+z')
    assert.equal(await editor.innerText(), original)
    await page.keyboard.press('Meta+Shift+z')
    assert.equal(await editor.innerText(), edited)
    await page.keyboard.press('Meta+s')
    const expected = content.replace('# Top', '# EDIT Top').trimEnd() + '\n'
    await page.waitForFunction(
      (expected) => window.__miloOutlineTest.writes.at(-1)?.markdown === expected,
      expected,
    )
    const saved = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1)?.markdown)
    assert(saved, 'manual save must produce the complete document')
    assert.equal(saved, expected)
    await page.getByRole('button', { name: 'Source', exact: true }).click()
    assert.equal(await page.locator('.source-editor textarea').inputValue(), saved)
    await page.evaluate(() => window.__miloOutlineTest.command('toggle-focus-mode'))
    await exit.waitFor()
    await page.keyboard.press('Escape')
    await exit.waitFor({ state: 'hidden' })
    results.push({ width, height, uiZoom, docZoom, geometry, fullSave: true, history: true })
    await page.close()
  }

  const page = await open({
    content: '# Print\n\n| A | B |\n| --- | --- |\n| left | right |\n',
    locale: 'en',
  })
  await page.evaluate(() => (window.__miloOutlineTest.savePath = '/test/layout.html'))
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page
    .getByRole('menuitem', { name: 'Export current document as HTML…', exact: true })
    .click()
  await page.waitForFunction(() => window.__miloOutlineTest.exports.length === 1)
  const html = await page.evaluate(() => window.__miloOutlineTest.exports[0].html)
  await writeFile(`${output}/table-export.html`, html)
  const print = await browser.newPage()
  await print.setContent(html)
  await print.emulateMedia({ media: 'print' })
  const printGeometry = []
  for (const width of [614.81, 656.3, 820]) {
    const measurement = await print.evaluate((width) => {
      document.body.style.width = `${width}px`
      const body = document.body.getBoundingClientRect()
      const table = document.querySelector('table').getBoundingClientRect()
      return { width, body: body.toJSON(), table: table.toJSON() }
    }, width)
    assert(
      measurement.table.right + 1 <= measurement.body.right,
      'collapsed outer border must remain inside the fractional print content width',
    )
    printGeometry.push(measurement)
  }
  results.push({ printGeometry })
  await print.close()
  await page.close()
  assert.deepEqual(errors, [])
  await writeFile(`${output}/ui-residuals.json`, JSON.stringify(results, null, 2))
  console.log(
    'PASS focus controls at title/scroll/zoom; selection, history, full save; print border inset (native IPC simulated)',
  )
} finally {
  await browser.close()
}
