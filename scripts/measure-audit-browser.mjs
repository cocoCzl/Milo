// Ordinary production frontend; real App/editor, mocked file IPC. Not native acceptance.
import { focusFirstText } from './focus-first-text.mjs'
import { writeFile } from 'node:fs/promises'
import { open, browser, output, errors } from './browserHarness.mjs'
import { samples } from './performanceSamples.mjs'
const results = []
try {
  for (const scenario of [
    'tabs-1',
    'tabs-5',
    'tabs-20',
    'plain-1mb',
    'structured-1mb',
    'long-code',
  ]) {
    for (let run = 0; run < 3; run++) {
      const content =
        scenario === 'long-code'
          ? '```ts\n' + 'const value = "中文"; // comment\n'.repeat(10000) + '```\n'
          : (samples[scenario] ?? samples['plain-1mb'])
      const start = performance.now()
      const page = await open({
        content,
        tabs: scenario.startsWith('tabs-') ? Number(scenario.slice(5)) : 1,
        locale: 'en',
      })
      const readyMs = performance.now() - start
      await page.waitForTimeout(1000)
      const initial = await page.evaluate(() => ({
        reads: window.__miloOutlineTest.reads.length,
        elements: document.querySelector('.ProseMirror').querySelectorAll('*').length,
        editors: document.querySelectorAll('.ProseMirror').length,
        heap: performance.memory?.usedJSHeapSize ?? null,
      }))
      await focusFirstText(page, scenario === 'long-code')
      await page.evaluate(() => {
        window.__auditInput = {}
        const dom = document.querySelector('.ProseMirror')
        const entries = []
        const observer = new PerformanceObserver((list) =>
          entries.push(...list.getEntries().map(({ duration }) => duration)),
        )
        observer.observe({ type: 'longtask', buffered: false })
        dom.addEventListener(
          'beforeinput',
          () => {
            window.__auditInput.start = performance.now()
          },
          { capture: true, once: true },
        )
        dom.addEventListener(
          'input',
          () => {
            const start = window.__auditInput.start
            window.__auditInput.eventHandlerMs = performance.now() - start
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                window.__auditInput.inputToFramesMs = performance.now() - start
              }),
            )
            setTimeout(() => {
              observer.disconnect()
              window.__auditInput.longTasksMs = entries
            }, 550)
          },
          { once: true },
        )
      })
      await page.keyboard.type('X')
      await page.waitForFunction(() => window.__auditInput.longTasksMs)
      const input = await page.evaluate(() => window.__auditInput)
      await page.keyboard.press('Meta+s')
      await page.waitForFunction(() =>
        window.__miloOutlineTest.writes.some((w) => w.markdown.includes('X')),
      )
      const saved = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1))
      if (!saved.markdown.includes('X')) throw new Error('Input never reached the saved model')
      console.log(scenario, run, initial.reads, input)
      results.push({
        scenario,
        run,
        bytes: Buffer.byteLength(content),
        readyMs,
        ...initial,
        ...input,
      })
      await page.close()
    }
  }
  if (errors.length) throw new Error(errors.join('\n'))
  await writeFile(
    `${output}/audit-performance.json`,
    JSON.stringify(
      {
        mode: 'ordinary production frontend, warm Chromium, simulated IPC; ready includes page creation and two frames; heap is JS only, not physical footprint',
        engine: browser.version(),
        results,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(results)
} finally {
  await browser.close()
}
