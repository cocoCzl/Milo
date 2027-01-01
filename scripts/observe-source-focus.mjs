import assert from 'node:assert/strict'
import { appendFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

// Separate instrumented pair only. Never send input, activate the target,
// change focus/selection, observe another document, or interact with IPC.
const [port, output] = process.argv.slice(2)
assert(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true')
assert(['9281', '9282'].includes(port))
assert.equal(
  resolve(output),
  resolve(process.env.RUNNER_TEMP, 'milo-focus', port === '9281' ? 'domA' : 'domB'),
)
const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
const pages = browser.contexts().flatMap((c) => c.pages())
assert.equal(pages.length, 1)
const page = pages[0]
await page.getByRole('tab', { name: 'B.md', exact: true }).waitFor()
await page.exposeFunction('__focusObservation', (data) => {
  appendFileSync(output + '/dom-input.jsonl', JSON.stringify(data) + '\n')
})
await page.evaluate(() => {
  const source = () =>
    document.querySelector('textarea[aria-label="B.md Markdown 源码（完整文件）"]')
  const observe = (event, phase) => {
    const field = source()
    if (!field || !field.isConnected || field.closest('[hidden]')) return
    if (event.type.startsWith('key') && !['Control', 'End'].includes(event.key)) return
    if (event.target !== field && event.target !== document && event.target !== window) return
    void window.__focusObservation({
      time: Date.now(),
      clock: performance.now(),
      phase,
      event: event.type,
      target: event.target === field ? 'source' : event.target === window ? 'window' : 'document',
      key: event.key,
      code: event.code,
      trusted: event.isTrusted,
      ctrl: event.ctrlKey,
      prevented: event.defaultPrevented,
      documentFocus: document.hasFocus(),
      active: document.activeElement === field,
      element: document.activeElement?.tagName,
      start: field.selectionStart,
      end: field.selectionEnd,
      length: field.value.length,
    })
  }
  for (const type of ['focus', 'blur', 'keydown', 'keyup', 'selectionchange']) {
    window.addEventListener(
      type,
      (event) => {
        observe(event, 'capture')
        queueMicrotask(() => observe(event, 'microtask'))
        requestAnimationFrame(() => observe(event, 'frame'))
      },
      { capture: true, passive: true },
    )
  }
})
page.once('close', () => process.exit(0))
browser.once('disconnected', () => process.exit(0))
writeFileSync(output + '/dom-ready.txt', 'Diagnostic observation only')
