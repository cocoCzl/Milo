// Ordinary and explicit VITE_MILO_PROFILE=1 production builds are separate runs.
// Real App/editor/history; synthetic in-memory IPC, never disk/native timings.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { open, browser, output, errors, settle } from './browserHarness.mjs'
import { focusFirstText } from './focus-first-text.mjs'
import { samples } from './performanceSamples.mjs'

const [label, mode] = process.argv.slice(2)
assert(label && ['ordinary', 'profile'].includes(mode) && process.env.MILO_OUTLINE_ARTIFACTS)
const results = []
try {
  for (const sample of ['small-mixed', 'structured-1mb'])
    for (let run = 0; run < 3; run++) {
      const content = samples[sample]
      const page = await open({ content, locale: 'en', tabs: 1 })
      const profiled = await page.evaluate(() => !!window.__miloMetrics)
      assert.equal(profiled, mode === 'profile')
      const operations = []
      const snapshot = () =>
        page.evaluate(() => ({
          metrics: window.__miloMetrics
            ? Object.fromEntries(
                [
                  'markdown-serialize',
                  'safe-save-ipc',
                  'save-ipc',
                  'input-beforeinput-insertText-to-model',
                ]
                  .filter((key) => window.__miloMetrics[key])
                  .map((key) => [
                    key,
                    {
                      count: window.__miloMetrics[key].count,
                      totalMs: window.__miloMetrics[key].totalMs,
                      maxMs: window.__miloMetrics[key].maxMs,
                    },
                  ]),
              )
            : null,
          writes: window.__miloOutlineTest.writes.length,
          reads: window.__miloOutlineTest.reads.length,
        }))
      const before = await snapshot()
      const save = async (name, expected) => {
        const previous = await snapshot(),
          start = performance.now()
        await page.keyboard.press('Meta+s')
        await page.waitForFunction(
          ({ writes, expected }) => {
            const test = window.__miloOutlineTest
            return test.writes.length > writes && test.writes.at(-1).markdown === expected
          },
          { writes: previous.writes, expected },
        )
        await settle(page)
        operations.push({
          name,
          operationMs: performance.now() - start,
          before: previous,
          after: await snapshot(),
        })
      }
      await focusFirstText(page)
      await page.keyboard.type('zSERIALprobez')
      await page.keyboard.press('Meta+s')
      await page.waitForFunction(() =>
        window.__miloOutlineTest.writes.at(-1)?.markdown.includes('zSERIALprobez'),
      )
      const edited = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown)
      assert.notEqual(edited, content)
      operations.push({ name: 'first-edit-save', before, after: await snapshot() })
      for (let cycle = 0; cycle < 3; cycle++) {
        await page.keyboard.press('Meta+z')
        await save(`undo-original-${cycle}`, content)
        await page.keyboard.press('Meta+Shift+z')
        await save(`redo-edited-${cycle}`, edited)
      }
      const noChangeBefore = await snapshot(),
        noChangeStart = performance.now()
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('Meta+f')
      await page.getByRole('textbox', { name: 'Find in document' }).fill('Writing')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Read', exact: true }).click()
      await page.getByRole('button', { name: 'Edit', exact: true }).click()
      await page.getByRole('button', { name: 'Source', exact: true }).click()
      await page.locator('.source-editor:not([hidden]) textarea').waitFor()
      await page.getByRole('button', { name: 'Edit', exact: true }).click()
      await page.locator('.document-view-host:not([hidden]) .ProseMirror').waitFor()
      await page.keyboard.press('Meta+s')
      await page.waitForTimeout(500) // Observe pending 350 ms publication; not a smoothness claim.
      const noChangeAfter = await snapshot()
      assert.equal(
        noChangeAfter.writes,
        noChangeBefore.writes,
        'unchanged save/mode/find must not write',
      )
      operations.push({
        name: 'selection-find-read-source-unchanged',
        operationMs: performance.now() - noChangeStart,
        before: noChangeBefore,
        after: noChangeAfter,
      })
      await focusFirstText(page)
      const autoStart = performance.now(),
        autoBefore = await snapshot()
      await page.keyboard.type('zAUTOprobez')
      await page.waitForFunction(() =>
        window.__miloOutlineTest.writes.at(-1)?.markdown.includes('zAUTOprobez'),
      )
      const autoSaved = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown)
      assert(autoSaved.includes('zSERIALprobez'))
      operations.push({
        name: 'new-edit-autosave',
        operationMs: performance.now() - autoStart,
        before: autoBefore,
        after: await snapshot(),
      })
      const tabBefore = await snapshot(),
        tabStart = performance.now()
      await page.evaluate(() => {
        const test = window.__miloOutlineTest
        test.setFile('/test/other.md', '# Other tab\n\nIndependent text\n')
        test.open('/test/other.md')
      })
      await page.getByRole('tab', { name: 'other.md', exact: true }).waitFor()
      await page
        .locator('.document-panel:not([hidden]) .milkdown-editor[aria-busy="false"]')
        .waitFor()
      await page.getByRole('tab', { name: 'outline-long.md', exact: true }).click()
      await page.keyboard.press('Meta+s')
      await page.waitForTimeout(400)
      assert.equal((await snapshot()).writes, tabBefore.writes)
      operations.push({
        name: 'open-other-tab-return-save-unchanged',
        operationMs: performance.now() - tabStart,
        before: tabBefore,
        after: await snapshot(),
      })
      assert.equal(
        await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown),
        autoSaved,
      )
      // Reopen a separate page with the actual saved bytes and verify Source,
      // so accepted DOM input alone is never treated as successful saving.
      await page.close()
      const reopened = await open({ content: autoSaved, locale: 'en' })
      await reopened.getByRole('button', { name: 'Source', exact: true }).click()
      assert.equal(
        await reopened.locator('.source-editor:not([hidden]) textarea').inputValue(),
        autoSaved,
      )
      await reopened.close()
      results.push({
        sample,
        run,
        bytes: Buffer.byteLength(content),
        sampleSHA256: createHash('sha256').update(content).digest('hex'),
        savedSHA256: createHash('sha256').update(autoSaved).digest('hex'),
        operations,
      })
      console.log(
        JSON.stringify({
          sample,
          run,
          operations: operations.map((op) => ({
            name: op.name,
            operationMs: op.operationMs,
            serialized: op.after.metrics?.['markdown-serialize'] ?? null,
          })),
        }),
      )
    }
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/serialization-${label}-${mode}.json`,
    JSON.stringify(
      {
        label,
        mode,
        engine: browser.version(),
        measurement:
          'Production Chromium 1440x900; real App and history; mocked IPC; three fresh pages/sample; operation clocks include automation and layout; explicit profile counters only in profile builds; no native disk claim',
        results,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}
