// Explicit production PROFILING frontend. IPC simulated, never native timing.
import { focusFirstText } from './focus-first-text.mjs'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, output, errors } from './browserHarness.mjs'
import { samples } from './performanceSamples.mjs'
const results = []
try {
  for (const name of ['plain-1mb', 'structured-1mb', 'long-code']) {
    const content =
      name === 'long-code'
        ? '```ts\n' + 'const value = "中文"; // comment\n'.repeat(10000) + '```\n'
        : samples[name]
    const p = await open({ content, locale: 'en' })
    await focusFirstText(p, name === 'long-code')
    const before = await p.evaluate(() => structuredClone(window.__miloMetrics))
    assert(before, 'Requires VITE_MILO_PROFILE=1 build')
    await p.keyboard.type('X')
    await p.waitForFunction(() => window.__miloMetrics['markdown-serialize']?.count > 0)
    const metrics = await p.evaluate(() => structuredClone(window.__miloMetrics))
    const profiles = await p.evaluate(() => window.__miloOutlineTest.profiles)
    results.push({
      name,
      bytes: Buffer.byteLength(content),
      before,
      after: metrics,
      open: profiles.find((x) => x.phase === 'ready'),
    })
    await p.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/editor-phases.json`,
    JSON.stringify(
      {
        mode: 'Explicit profiling frontend, warm Chromium, simulated IPC; no native performance claim',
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
