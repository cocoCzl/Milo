// Product export pipeline; native IPC/picker mocked. Inspect standalone HTML
// and actual Chromium-printed PDF, not only model/data attributes.
import assert from 'node:assert/strict'
import { writeFile, readFile } from 'node:fs/promises'
import { open, browser, output, errors } from './browserHarness.mjs'
const baseline = process.env.MILO_EXPORT_BASELINE === '1'
const exportedPlatform = process.env.MILO_EXPORTED_PLATFORM || 'Windows'
const image = (await readFile(new URL('../src-tauri/icons/icon.png', import.meta.url))).toString(
  'base64',
)
const source =
  '# Task export regression\n\n中文导出验证：任务状态、图片与分页。\n\n- [ ] Shape the draft\n- [x] Review the outline\n  - [ ] Nested pending\n  - [x] Nested complete\n\n| Area | Status |\n| --- | --- |\n| Export | Test |\n\n```typescript\nconst product = "Milo"\n```\n\n```mermaid\nflowchart LR; A[Start]-->B[End]\n```\n\n![local](data:image/png;base64,' +
  image +
  ')\n'
const observations = []
try {
  let html
  if (process.env.MILO_EXPORTED_HTML) {
    html = await readFile(process.env.MILO_EXPORTED_HTML, 'utf8')
  } else {
    const page = await open({ content: source, locale: 'en' })
    await page.locator('.milkdown-editor[aria-busy="false"]').waitFor()
    await page.evaluate(() => {
      window.__miloOutlineTest.savePath = '/test/tasks.html'
    })
    await page.getByRole('button', { name: 'More actions', exact: true }).click()
    await page
      .getByRole('menuitem', { name: 'Export current document as HTML…', exact: true })
      .click()
    await page.waitForFunction(() => window.__miloOutlineTest.exports.length === 1)
    html = await page.evaluate(() => window.__miloOutlineTest.exports[0].html)
  }
  await writeFile(`${output}/task-export.html`, html)
  const standalone = await browser.newPage()
  await standalone.setContent(html)
  await standalone
    .locator('img')
    .evaluateAll((images) => Promise.all(images.map((img) => img.decode())))
  await standalone.evaluate(() => document.fonts.ready)
  for (const media of ['screen', 'print']) {
    await standalone.emulateMedia({ media })
    const tasks = await standalone.locator('li[data-checked]').evaluateAll((items) =>
      items.map((item) => ({
        text: item.querySelector('p')?.textContent,
        state: item.dataset.checked,
        listStyle: getComputedStyle(item).listStyleType,
        strike: getComputedStyle(item.querySelector('p')).textDecorationLine,
        checkbox: !!item.querySelector('input[type=checkbox]'),
        checked: item.querySelector('input')?.checked,
        boxWidth: item.querySelector('input')?.getBoundingClientRect().width,
      })),
    )
    const diagrams = await standalone.locator('svg').evaluateAll((items) =>
      items.map((svg) => {
        const view = svg.viewBox.baseVal
        const content = svg.querySelector(':scope > g')?.getBBox()
        return {
          viewBox: { x: view.x, y: view.y, width: view.width, height: view.height },
          content: content && {
            x: content.x,
            y: content.y,
            width: content.width,
            height: content.height,
          },
          fitsViewBox:
            !!content &&
            content.x >= view.x &&
            content.y >= view.y &&
            content.x + content.width <= view.x + view.width &&
            content.y + content.height <= view.y + view.height,
        }
      }),
    )
    observations.push({ media, tasks, diagrams })
    if (!baseline)
      assert(
        diagrams.every((diagram) => diagram.fitsViewBox),
        'Export Mermaid contents exceed SVG viewBox',
      )
    assert.equal(tasks.length, 4)
    assert.deepEqual(
      tasks.map((task) => task.state),
      ['false', 'true', 'false', 'true'],
    )
    if (!baseline)
      for (const task of tasks) {
        assert(task.checkbox && task.boxWidth > 8)
        assert.equal(task.checked, task.state === 'true')
        assert.equal(task.strike.includes('line-through'), task.state === 'true')
        assert.equal(task.listStyle, 'none')
      }
    await standalone.screenshot({ path: `${output}/task-export-${media}.png`, fullPage: true })
  }
  assert.equal(await standalone.locator('table').count(), 1)
  assert.equal(await standalone.locator('pre').count(), 1)
  assert.equal(await standalone.locator('svg').count(), 1)
  assert.equal(await standalone.locator('img').count(), 1)
  if (process.env.MILO_BROWSER !== 'webkit')
    await standalone.pdf({ path: `${output}/task-export.pdf`, format: 'A4', printBackground: true })
  await writeFile(
    `${output}/task-export-observations.json`,
    JSON.stringify(
      {
        baseline,
        observations,
        scope: process.env.MILO_EXPORTED_HTML
          ? `actual ${exportedPlatform} product HTML + independent browser HTML/PDF rendering; not system PDF acceptance`
          : 'actual product HTML renderer + standalone browser/PDF; native picker IPC simulated',
      },
      null,
      2,
    ),
  )
  assert.deepEqual(errors, [])
  console.log(
    baseline
      ? 'BASELINE: product task markers/strike observations preserved; not a fix.'
      : 'PASS: product HTML/print task states and strike; table/code/image/SVG present. Mermaid layout bounds recorded separately.',
  )
} finally {
  await browser.close()
}
