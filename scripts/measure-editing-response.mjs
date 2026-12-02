// Fixed production workload. IPC is simulated; timings are renderer/automation,
// never native disk, physical display latency or continuous-scroll acceptance.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { open, browser, output, errors } from './browserHarness.mjs'
import { focusFirstText } from './focus-first-text.mjs'
import { samples, describeSample } from './performanceSamples.mjs'
const [label, mode] = process.argv.slice(2)
const phaseProbe = process.env.MILO_EDITING_PHASES === '1'
assert(label && ['ordinary', 'profile'].includes(mode) && process.env.MILO_OUTLINE_ARTIFACTS)
assert(process.env.MILO_BROWSER !== 'webkit', 'This timing probe requires Chromium/CDP')
assert(!phaseProbe || mode === 'profile', 'Layout attribution is explicitly diagnostic')
const fixtures = {
  development: await readFile(
    process.env.MILO_EDITING_DOCUMENT || new URL('../docs/DEVELOPMENT.md', import.meta.url),
    'utf8',
  ),
  'plain-1mb': samples['plain-1mb'],
  'structured-1mb': samples['structured-1mb'],
}
const results = []
try {
  for (const [sample, content] of Object.entries(fixtures)) {
    if (phaseProbe && sample !== 'structured-1mb') continue
    for (let run = 0; run < (phaseProbe ? 1 : 3); run++) {
      const page = await open({ content, locale: 'en' })
      assert.equal(await page.evaluate(() => !!window.__miloMetrics), mode === 'profile')
      await focusFirstText(page)
      await page.waitForTimeout(500)
      await page.evaluate(() => {
        const probe = (window.__editingProbe = { inputs: [], tasks: [], gaps: [], raf: 0 })
        probe.observer = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) probe.tasks.push({ at: e.startTime, ms: e.duration })
        })
        probe.observer.observe({ type: 'longtask' })
        const frame = (at) => {
          if (probe.lastFrame) probe.gaps.push({ at, ms: at - probe.lastFrame })
          probe.lastFrame = at
          probe.raf = requestAnimationFrame(frame)
        }
        probe.raf = requestAnimationFrame(frame)
        document.addEventListener(
          'beforeinput',
          (event) => {
            if (!event.target.closest?.('.ProseMirror')) return
            const record = { at: performance.now(), type: event.inputType }
            probe.inputs.push(record)
            requestAnimationFrame(() => {
              record.nextFrameMs = performance.now() - record.at
            })
          },
          true,
        )
      })
      const cdp = mode === 'profile' ? await page.context().newCDPSession(page) : null
      if (cdp) {
        await cdp.send('Performance.enable')
        await cdp.send('Profiler.enable')
        await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
        await cdp.send('Profiler.start')
      }
      const snapshot = async () => ({
        ...(await page.evaluate(() => ({
          at: performance.now(),
          metrics: window.__miloMetrics ? structuredClone(window.__miloMetrics) : null,
          writes: window.__miloOutlineTest.writes.length,
        }))),
        browser: cdp
          ? Object.fromEntries(
              (await cdp.send('Performance.getMetrics')).metrics
                .filter(({ name }) =>
                  [
                    'LayoutDuration',
                    'RecalcStyleDuration',
                    'ScriptDuration',
                    'TaskDuration',
                    'LayoutCount',
                  ].includes(name),
                )
                .map(({ name, value }) => [name, value]),
            )
          : undefined,
      })
      const operations = []
      const operation = async (name, task) => {
        const before = await snapshot()
        await task()
        operations.push({ name, before, after: await snapshot() })
      }
      const typeFixed = async (text) => {
        // Schedule outside the renderer so an expensive renderer task cannot
        // silently postpone the intended next key. Round-trip includes driver.
        const start = performance.now()
        const requests = [...text].map(
          (key, i) =>
            new Promise((resolve, reject) => {
              setTimeout(async () => {
                const sent = performance.now()
                try {
                  await page.keyboard.press(key)
                  resolve({
                    intendedMs: i * 80,
                    sentMs: sent - start,
                    roundTripMs: performance.now() - sent,
                  })
                } catch (reason) {
                  reject(reason)
                }
              }, i * 80)
            }),
        )
        const keys = await Promise.all(requests)
        return keys
      }
      let keys
      await operation('continuous-30', async () => {
        keys = await typeFixed('abcdefghijklmnopqrstuvwxyzabcd')
      })
      operations.at(-1).keys = keys
      await operation('pause-600', () => page.waitForTimeout(600))
      await operation('resumed-10', async () => {
        keys = await typeFixed('efghijklmn')
      })
      operations.at(-1).keys = keys
      const pasted =
        '\nA fixed pasted paragraph with 中文, punctuation and a literal asterisk * in text.\n'.repeat(
          4,
        )
      await operation('paste', () =>
        page.evaluate((text) => {
          const transfer = new DataTransfer()
          transfer.setData('text/plain', text)
          document.querySelector('.document-panel:not([hidden]) .ProseMirror').dispatchEvent(
            new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData: transfer,
            }),
          )
        }, pasted),
      )
      await operation('immediate-save', async () => {
        await page.keyboard.press('Meta+s')
        await page.waitForFunction(() =>
          window.__miloOutlineTest.writes.at(-1)?.markdown.includes('A fixed pasted paragraph'),
        )
      })
      await operation('settle-1600', () => page.waitForTimeout(1600))
      const saved = await page.evaluate(() => window.__miloOutlineTest.writes.at(-1).markdown)
      assert(saved.includes('abcdefghijklmnopqrstuvwxyzabcdefghijklmn'))
      assert.equal(saved.split('A fixed pasted paragraph').length - 1, 4)
      const probe = await page.evaluate(() => {
        const p = window.__editingProbe
        p.observer.disconnect()
        cancelAnimationFrame(p.raf)
        return { inputs: p.inputs, tasks: p.tasks, gaps: p.gaps }
      })
      let cpu
      if (cdp) {
        const { profile } = await cdp.send('Profiler.stop')
        await writeFile(
          `${output}/editing-${label}-${sample}-r${run}.cpuprofile`,
          JSON.stringify(profile),
        )
        const byId = new Map(profile.nodes.map((n) => [n.id, n]))
        const times = new Map()
        for (let i = 0; i < profile.samples.length; i++) {
          const node = byId.get(profile.samples[i])
          const key = JSON.stringify(node.callFrame)
          times.set(key, (times.get(key) || 0) + profile.timeDeltas[i] / 1000)
        }
        cpu = [...times]
          .map(([key, selfMs]) => ({ ...JSON.parse(key), selfMs }))
          .sort((a, b) => b.selfMs - a.selfMs)
        await cdp.detach()
      }
      // Source is a separate exact-text read of the saved session state.
      await page.getByRole('button', { name: 'Source', exact: true }).click()
      assert.equal(await page.locator('.source-editor:not([hidden]) textarea').inputValue(), saved)
      const result = {
        sample: describeSample(sample, content),
        run,
        operations,
        probe,
        cpu,
        savedSHA256: createHash('sha256').update(saved).digest('hex'),
      }
      results.push(result)
      await writeFile(`${output}/editing-${label}-${mode}-${sample}-r${run}.md`, saved)
      console.log(
        JSON.stringify({
          label,
          mode,
          sample,
          run,
          tasks: probe.tasks,
          serialization: operations.at(-1).after.metrics?.['markdown-serialize'],
          inputMaxMs: Math.max(...probe.inputs.map((i) => i.nextFrameMs || 0)),
        }),
      )
      await page.close()
    }
  }
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/editing-${label}-${mode}.json`,
    JSON.stringify(
      {
        label,
        mode,
        phaseProbe,
        engine: browser.version(),
        viewport: '1440x900',
        note: `Production frontend; real App/editor; simulated IPC, synthetic plain-text paste; 80 ms externally scheduled keys. beforeinput-to-next-rAF is a rendering opportunity, not verified display latency; key round trip includes driver. Long Tasks API >=50 ms observation threshold. CPU sampling (1 ms) only in profile builds. ${phaseProbe ? 'One separate structural page for layout attribution, excluded from three-run medians.' : 'Three fresh pages/sample, all valid runs retained.'}`,
        results,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}
