// Fixed production input comparison. No native timing/memory claims. Run alone.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkStringify from 'remark-stringify'
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping'
import { open, browser, output, errors } from './browserHarness.mjs'
import { samples, describeSample } from './performanceSamples.mjs'
import { focusFirstText } from './focus-first-text.mjs'
const [label, mode] = process.argv.slice(2)
assert(label && ['ordinary', 'profile'].includes(mode) && process.env.MILO_OUTLINE_ARTIFACTS)
assert(process.env.MILO_BROWSER !== 'webkit', 'CDP timing attribution requires Chromium')
const names = (process.env.MILO_INPUT_SAMPLES || 'structured-1mb,long-code,plain-1mb').split(',')
const runs = Number(process.env.MILO_INPUT_RUNS || 3)
assert(runs >= 1 && names.every((name) => samples[name]))
const hash = (value) => createHash('sha256').update(value).digest('hex')
const processor = unified().use(remarkParse).use(remarkGfm).use(remarkStringify)
const continuous = 'abcdefghijklmnopqrstuvwxyzabcd',
  resumed = 'efghijklmn'
const inserted = 'X' + continuous + resumed
const results = []
const maps = new Map()
async function sourceFrame(frame) {
  if (!process.env.MILO_INPUT_DIST || !frame.url?.includes('/assets/')) return frame
  const file = new URL(frame.url).pathname.split('/').at(-1)
  if (!maps.has(file)) {
    try {
      maps.set(
        file,
        new TraceMap(
          JSON.parse(await readFile(`${process.env.MILO_INPUT_DIST}/assets/${file}.map`, 'utf8')),
        ),
      )
    } catch {
      maps.set(file, null)
    }
  }
  const map = maps.get(file)
  return map
    ? {
        ...frame,
        original: originalPositionFor(map, {
          line: frame.lineNumber + 1,
          column: frame.columnNumber,
        }),
      }
    : frame
}
async function saveJSON(name, value) {
  await writeFile(`${output}/${name}`, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
}
try {
  for (const name of names) {
    const content = samples[name]
    for (let run = 0; run < runs; run++) {
      const id = `${label}-${mode}-${name}-r${run}`
      const start = performance.now()
      const page = await open({
        content,
        locale: 'en',
        width: 1440,
        height: 900,
        uiZoom: 100,
        docZoom: 100,
      })
      const readyMs = performance.now() - start
      let cdp, finalSaved, expected, probe
      try {
        assert.equal(await page.evaluate(() => !!window.__miloMetrics), mode === 'profile')
        if (process.env.MILO_INPUT_VARIANT === 'code-spellcheck-off')
          await page.locator('.ProseMirror pre').evaluate((pre) => {
            pre.spellcheck = false
          })
        await focusFirstText(page, name === 'long-code')
        const beforeModel = await page.evaluate((code) => {
          const dom = document.querySelector('.document-panel:not([hidden]) .ProseMirror')
          const target = dom.querySelector(code ? 'pre' : 'p')
          const text = document.createTreeWalker(target, NodeFilter.SHOW_TEXT).nextNode()
          dom.focus()
          const range = document.createRange()
          range.setStart(text, 0)
          range.collapse(true)
          const selection = getSelection()
          selection.removeAllRanges()
          selection.addRange(range)
          dom.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
          const desc = dom.pmViewDesc
          const from = desc.node.resolve(
            desc.posFromDOM(selection.anchorNode, selection.anchorOffset, 1),
          )
          if (
            from.parentOffset !== 0 ||
            from.parent.type.name !== (code ? 'code_block' : 'paragraph')
          )
            throw new Error('Input target is not at the intended model boundary')
          return desc.node.toJSON()
        }, name === 'long-code')
        // An independent fixed-fixture AST oracle, never derived from saved output.
        const tree = processor.parse(content)
        const astTarget = tree.children.find(
          (node) => node.type === (name === 'long-code' ? 'code' : 'paragraph'),
        )
        if (name === 'long-code') astTarget.value = inserted + astTarget.value
        else astTarget.children[0].value = inserted + astTarget.children[0].value
        expected = processor.stringify(tree)
        const expectedModel = structuredClone(beforeModel)
        const modelTarget = expectedModel.content.find(
          (node) => node.type === (name === 'long-code' ? 'code_block' : 'paragraph'),
        )
        assert.equal(modelTarget.content[0].type, 'text')
        modelTarget.content[0].text = inserted + modelTarget.content[0].text
        await page.waitForTimeout(500)
        const elements = await page.locator('.ProseMirror *').count()
        await page.evaluate(() => {
          const dom = document.querySelector('.document-panel:not([hidden]) .ProseMirror'),
            desc = dom.pmViewDesc
          const p = (window.__documentInput = {
            inputs: [],
            tasks: [],
            frames: [],
            lastDoc: desc.node,
          })
          p.longTasks = new PerformanceObserver((list) => {
            for (const e of list.getEntries()) p.tasks.push({ at: e.startTime, ms: e.duration })
          })
          p.longTasks.observe({ type: 'longtask', buffered: false })
          p.beforeInput = (event) => {
            const record = {
              at: performance.now(),
              type: event.inputType,
              data: event.data,
              trusted: event.isTrusted,
            }
            p.inputs.push(record)
            requestAnimationFrame(() => {
              record.nextRafMs = performance.now() - record.at
            })
          }
          p.input = () => {
            const record = p.inputs.at(-1)
            if (record) record.inputEventMs = performance.now() - record.at
          }
          dom.addEventListener('beforeinput', p.beforeInput, true)
          dom.addEventListener('input', p.input)
          p.domObserver = new MutationObserver(() => {
            if (p.lastDoc === desc.node) return
            p.lastDoc = desc.node
            const record = p.inputs.at(-1)
            if (!record || record.observedModelMs !== undefined) return
            const selection = getSelection()
            const from = desc.node.resolve(
              desc.posFromDOM(selection.anchorNode, selection.anchorOffset, 1),
            )
            const offset = from.parentOffset
            record.acceptedAtCursor =
              from.parent.textBetween(Math.max(0, offset - (record.data?.length || 0)), offset) ===
              record.data
            record.observedModelMs = performance.now() - record.at
          })
          p.domObserver.observe(dom, { characterData: true, childList: true, subtree: true })
          const frame = (at) => {
            if (p.previousFrame) p.frames.push({ at, gapMs: at - p.previousFrame })
            p.previousFrame = at
            p.raf = requestAnimationFrame(frame)
          }
          p.raf = requestAnimationFrame(frame)
        })
        cdp = await page.context().newCDPSession(page)
        await cdp.send('Performance.enable')
        if (mode === 'profile') {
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
          browser: Object.fromEntries(
            (await cdp.send('Performance.getMetrics')).metrics
              .filter(({ name }) =>
                [
                  'LayoutDuration',
                  'RecalcStyleDuration',
                  'ScriptDuration',
                  'TaskDuration',
                  'LayoutCount',
                  'RecalcStyleCount',
                ].includes(name),
              )
              .map(({ name, value }) => [name, value]),
          ),
        })
        const operations = []
        const operation = async (name, task) => {
          const before = await snapshot(),
            clock = performance.now()
          const detail = await task()
          operations.push({
            name,
            before,
            after: await snapshot(),
            driverOperationMs: performance.now() - clock,
            detail,
          })
        }
        const typeFixed = (text) => {
          const clock = performance.now()
          return Promise.all(
            [...text].map(
              (key, i) =>
                new Promise((resolve, reject) => {
                  setTimeout(async () => {
                    const sent = performance.now()
                    try {
                      await page.keyboard.press(key)
                      resolve({
                        intendedMs: i * 80,
                        sentMs: sent - clock,
                        driverRoundTripMs: performance.now() - sent,
                      })
                    } catch (error) {
                      reject(error)
                    }
                  }, i * 80)
                }),
            ),
          )
        }
        await operation('isolated-input', () => page.keyboard.press('X'))
        await operation('idle-600', () => page.waitForTimeout(600))
        await operation('continuous-30', () => typeFixed(continuous))
        await operation('pause-600', () => page.waitForTimeout(600))
        await operation('resumed-10', () => typeFixed(resumed))
        await operation('manual-save', async () => {
          await page.keyboard.press('Meta+s')
          await page.waitForFunction(() => window.__miloOutlineTest.writes.length > 0)
        })
        await operation('settle-1600', () => page.waitForTimeout(1600))
        const measured = await page.evaluate(() => {
          const p = window.__documentInput,
            dom = document.querySelector('.ProseMirror')
          p.longTasks.disconnect()
          p.domObserver.disconnect()
          cancelAnimationFrame(p.raf)
          dom.removeEventListener('beforeinput', p.beforeInput, true)
          dom.removeEventListener('input', p.input)
          return {
            probe: { inputs: p.inputs, tasks: p.tasks, frames: p.frames },
            model: dom.pmViewDesc.node.toJSON(),
            saved: window.__miloOutlineTest.writes.at(-1)?.markdown,
          }
        })
        probe = measured.probe
        finalSaved = measured.saved
        let cpu
        if (mode === 'profile') {
          const { profile } = await cdp.send('Profiler.stop')
          await writeFile(`${output}/${id}.cpuprofile`, JSON.stringify(profile), { flag: 'wx' })
          const nodes = new Map(profile.nodes.map((node) => [node.id, node])),
            times = new Map()
          for (let i = 0; i < profile.samples.length; i++) {
            const frame = nodes.get(profile.samples[i]).callFrame,
              key = JSON.stringify(frame)
            times.set(key, (times.get(key) || 0) + profile.timeDeltas[i] / 1000)
          }
          cpu = await Promise.all(
            [...times]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 80)
              .map(async ([key, selfMs]) => ({ ...(await sourceFrame(JSON.parse(key))), selfMs })),
          )
        }
        await cdp.detach()
        cdp = null
        await writeFile(`${output}/${id}.actual.md`, finalSaved || '', { flag: 'wx' })
        await writeFile(`${output}/${id}.expected.md`, expected, { flag: 'wx' })
        assert.deepEqual(
          measured.model,
          expectedModel,
          'Entire final model must equal the independently expected original model plus fixed input',
        )
        assert.equal(
          finalSaved,
          expected,
          'Entire saved Markdown must equal the independent fixed-fixture AST oracle',
        )
        assert.equal(probe.inputs.length, inserted.length)
        assert(
          probe.inputs.every((input) => input.trusted && input.acceptedAtCursor),
          'Every input must enter the model at its cursor',
        )
        // Separate exact-text read after the measured interval.
        await page.getByRole('button', { name: 'Source', exact: true }).click()
        assert.equal(
          await page.locator('.source-editor:not([hidden]) textarea').inputValue(),
          expected,
        )
        const result = {
          id,
          sample: describeSample(name, content),
          run,
          readyDriverMs: readyMs,
          elements,
          inserted,
          expectedBytes: Buffer.byteLength(expected),
          expectedSHA256: hash(expected),
          actualSHA256: hash(finalSaved),
          fullModelVerified: true,
          fullSavedTextVerified: true,
          operations,
          probe,
          cpu,
        }
        await saveJSON(`${id}.json`, result)
        results.push(result)
        console.log(
          JSON.stringify({
            id,
            accepted: probe.inputs.length,
            maxObservedModelMs: Math.max(...probe.inputs.map((i) => i.observedModelMs)),
            tasks: probe.tasks,
            serialize: operations.at(-1).after.metrics?.['markdown-serialize'],
            fullTextVerified: true,
          }),
        )
      } catch (error) {
        const partial = await page.evaluate(() => ({
          probe: window.__documentInput
            ? { inputs: window.__documentInput.inputs, tasks: window.__documentInput.tasks }
            : null,
          saved: window.__miloOutlineTest.writes.at(-1)?.markdown,
          metrics: window.__miloMetrics ?? null,
        }))
        await saveJSON(`${id}.failure.json`, {
          error: String(error),
          sample: describeSample(name, content),
          partial,
        })
        throw error
      } finally {
        if (cdp) await cdp.detach()
        await page.close()
      }
    }
  }
  assert.deepEqual(errors, [])
  await saveJSON(`${label}-${mode}-summary.json`, {
    label,
    mode,
    variant: process.env.MILO_INPUT_VARIANT ?? 'unchanged',
    browser: browser.version(),
    protocol:
      'isolated X; idle600; 30 keys externally at80ms; pause600; 10 keys at80ms; manual save; settle1600',
    note: 'Ordinary production is separate from opt-in profile builds. DOM MutationObserver-to-model observation includes delivery overhead; inputEventMs is native input event phase only; rAF is a rendering opportunity, not physical presentation. Driver timings include automation. CDP durations overlap JS/dispatch/library clocks and must not be summed. Full original-model-plus-input and complete canonical Markdown/Source equality required. Simulated IPC, no native latency/footprint claim.',
    results,
  })
} finally {
  await browser.close()
}
