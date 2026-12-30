// Real App/parser/Mermaid/FileReader/decode. Only native IPC/pickers are simulated.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, output, errors, settle } from './browserHarness.mjs'
const graph = '```mermaid\nflowchart LR; A-->B\n```\n\n'
const observations = []
async function start(page, format) {
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page
    .getByRole('menuitem', {
      name:
        format === 'html'
          ? 'Export current document as HTML…'
          : 'Print current document / Save as PDF…',
      exact: true,
    })
    .click()
}
const editorFor = (page) => page.locator('.document-panel:not([hidden]) .ProseMirror')
try {
  for (const format of ['html', 'pdf']) {
    const page = await open({
      locale: 'en',
      content: graph + '![remote](https://example.com/export-never-fetch.png)',
    })
    const requests = []
    page.on('request', (request) => {
      if (/\/mermaid(?:\.core|-|\.js)|export-never-fetch/.test(request.url()))
        requests.push(request.url())
    })
    await start(page, format)
    await page.getByRole('alert').filter({ hasText: 'remote images' }).waitFor()
    assert.deepEqual(requests, [], 'preflight must not render Mermaid or load remote images')
    assert.equal(await page.evaluate(() => window.__miloOutlineTest.exportImageReads.length), 0)
    await page.close()

    const content =
      '# Snapshot\n\n' + graph + '![one](image.png)\n\n![two](assets/../image.png)\n\nTail text\n'
    const live = await open({ locale: 'en', content, width: 720, height: 520, uiZoom: 140 })
    const editor = editorFor(live)
    const identity = await editor.elementHandle()
    await live.evaluate(() => {
      const test = window.__miloOutlineTest
      test.savePath = '/test/export.html'
      test.readExportImage = () =>
        new Promise((resolve) => {
          test.releaseImage = () =>
            resolve(
              Array.from(
                atob(
                  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=',
                ),
                (c) => c.charCodeAt(0),
              ),
            )
        })
      test.progress = []
      new MutationObserver(() => {
        const text = document.querySelector('.export-progress [role=status]')?.textContent
        if (text && test.progress.at(-1) !== text) test.progress.push(text)
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    })
    await start(live, format)
    await live.waitForFunction(() => !!window.__miloOutlineTest.releaseImage)
    await live.getByRole('status').filter({ hasText: 'Processing images · 0/2' }).waitFor()
    await editor.locator('h1').click()
    await live.keyboard.press('Meta+ArrowRight')
    await live.keyboard.insertText(' LIVE')
    const edited = await editor.innerText()
    const selection = await editor.evaluate(() => {
      const s = getSelection()
      return [s.anchorOffset, s.focusOffset, s.anchorNode?.textContent]
    })
    await live.getByRole('button', { name: 'Cancel export', exact: true }).click()
    await live.getByText('Export cancelled. No output was submitted.', { exact: true }).waitFor()
    assert(
      await editor.evaluate((el) => el === document.activeElement),
      'progress and pointer cancellation retain editor focus',
    )
    assert.equal(await editor.innerText(), edited)
    assert.deepEqual(
      await editor.evaluate(() => {
        const s = getSelection()
        return [s.anchorOffset, s.focusOffset, s.anchorNode?.textContent]
      }),
      selection,
    )
    await live.evaluate(() => {
      window.__miloOutlineTest.releaseImage()
      delete window.__miloOutlineTest.releaseImage
    })
    await settle(live)
    assert.deepEqual(
      await live.evaluate(() => [
        window.__miloOutlineTest.exports.length,
        window.__miloOutlineTest.printRequests.length,
      ]),
      [0, 0],
    )
    await live.keyboard.press('Meta+z')
    assert.equal(await editor.locator('h1').innerText(), 'Snapshot')
    await live.keyboard.press('Meta+Shift+z')
    assert.equal(await editor.innerText(), edited)

    // Retry owns a new cache and snapshot. Live edits during its read are not exported.
    await live.evaluate(() => {
      window.__miloOutlineTest.exportOutput = () =>
        new Promise((resolve) => {
          window.__miloOutlineTest.releaseOutput = resolve
        })
    })
    await start(live, format)
    await live.waitForFunction(() => !!window.__miloOutlineTest.releaseImage)
    await editor.locator('h1').click()
    await live.keyboard.press('Meta+ArrowRight')
    await live.keyboard.insertText(' NEWER')
    const newer = await editor.innerText()
    await live.evaluate(() => window.__miloOutlineTest.releaseImage())
    await live.waitForFunction(() => !!window.__miloOutlineTest.releaseOutput)
    assert.equal(
      await live.getByRole('button', { name: 'Cancel export', exact: true }).count(),
      0,
      'commit is no longer cancellable in the app',
    )
    await live
      .getByText(format === 'html' ? 'Writing HTML file' : 'Opening system print', { exact: true })
      .waitFor()
    assert(await editor.evaluate((el) => el === document.activeElement))
    await live.screenshot({ path: `${output}/export-${format}-commit.png` })
    await live.evaluate(() => window.__miloOutlineTest.releaseOutput(null))
    await live.waitForFunction(
      (format) =>
        (format === 'html'
          ? window.__miloOutlineTest.exports
          : window.__miloOutlineTest.printRequests
        ).length === 1,
      format,
    )
    const result = await live.evaluate(
      (format) => ({
        html: (format === 'html'
          ? window.__miloOutlineTest.exports
          : window.__miloOutlineTest.printRequests)[0].html,
        reads: window.__miloOutlineTest.exportImageReads,
        progress: window.__miloOutlineTest.progress,
      }),
      format,
    )
    assert(result.html.includes('Snapshot LIVE'))
    assert(!result.html.includes('NEWER'))
    assert.equal((result.html.match(/data:image\/png;base64,/g) ?? []).length, 2)
    assert(result.html.includes('<svg'))
    assert.equal(
      result.reads.length,
      2,
      'one image read in each of two tasks, despite repeated placements',
    )
    assert(result.progress.some((text) => text.includes('Converting diagrams · 1/1')))
    assert(result.progress.some((text) => text.includes('Processing images · 2/2')))
    assert.equal(await editor.innerText(), newer)
    assert(await identity.evaluate((el) => el === document.querySelector('.ProseMirror')))
    await live.keyboard.press('Meta+s')
    await live.waitForFunction(() =>
      window.__miloOutlineTest.writes.at(-1)?.markdown.includes('NEWER'),
    )
    await live.keyboard.press('Meta+z')
    assert.equal(await editor.innerText(), edited)
    await live.keyboard.press('Meta+Shift+z')
    assert.equal(await editor.innerText(), newer)
    await writeFile(`${output}/export-${format}.html`, result.html)
    observations.push({
      format,
      reads: result.reads,
      progress: result.progress,
      snapshot: true,
      history: true,
      focus: true,
    })
    await live.close()

    const oversized = await open({
      locale: 'en',
      content: Array.from({ length: 40 }, (_, i) => `![${i}](image.png)`).join('\n\n'),
    })
    await oversized.evaluate(() => {
      const test = window.__miloOutlineTest
      test.readExportImage = async () => new ArrayBuffer(1024 * 1024)
      test.encodes = 0
      const encode = FileReader.prototype.readAsDataURL
      FileReader.prototype.readAsDataURL = function (blob) {
        test.encodes++
        return encode.call(this, blob)
      }
    })
    await start(oversized, format)
    await oversized.getByRole('alert').filter({ hasText: '48 MiB output budget' }).waitFor()
    assert.deepEqual(
      await oversized.evaluate(() => ({
        reads: window.__miloOutlineTest.exportImageReads.length,
        encodes: window.__miloOutlineTest.encodes,
        outputs:
          window.__miloOutlineTest.exports.length + window.__miloOutlineTest.printRequests.length,
      })),
      { reads: 1, encodes: 0, outputs: 0 },
    )
    await oversized.close()
  }
  const win = await open({ locale: 'en', platform: 'Win32', content: '# Direct PDF' })
  for (const written of [false, true]) {
    await win.evaluate((value) => {
      window.__miloOutlineTest.pdfResult = value
    }, written)
    await win.getByRole('button', { name: 'More actions', exact: true }).click()
    const item = (name) => win.getByRole('menuitem', { name, exact: true })
    assert.equal(await item('Print current document / Save as PDF…').count(), 0)
    await item('Print current document…').waitFor()
    await item('Export current document as PDF…').click()
    await win.waitForFunction(
      (count) =>
        window.__miloOutlineTest.pdfRequests.length === count &&
        !document.querySelector('.export-progress'),
      written ? 2 : 1,
    )
    if (!written) await win.getByText('Export cancelled. No output was submitted.').waitFor()
  }
  const result = await win.evaluate(() => {
    const t = window.__miloOutlineTest
    return { pdf: t.pdfRequests, other: t.printRequests.length + t.exports.length }
  })
  assert.equal(result.other, 0)
  assert.match(result.pdf[1].html, /Direct PDF/)
  await win.close()
  assert.deepEqual(errors, [])
  await writeFile(`${output}/export-workflow.json`, JSON.stringify(observations, null, 2))
  console.log(
    `PASS HTML/print preflight, real graph/image pipeline, staged counts/focus, cancellation/late result/retry, 48 MiB budget and immutable snapshots/history (${process.env.MILO_BROWSER || 'chromium'}; IPC simulated)`,
  )
} finally {
  await browser.close()
}
