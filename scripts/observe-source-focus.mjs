import assert from 'node:assert/strict'
import { appendFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { once } from 'node:events'

// Separate instrumented pair only. Never send input, activate the target,
// change focus/selection, observe another document, or interact with IPC.
const [port, output] = process.argv.slice(2)
assert(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true')
assert(['9281', '9282'].includes(port))
assert.equal(
  resolve(output).toLowerCase(),
  resolve(process.env.RUNNER_TEMP, 'milo-focus', port === '9281' ? 'domA' : 'domB').toLowerCase(),
)
// Attach only to the already running local test page. No browser context
// initialization, activation, or selection/focus commands.
const endpoint = 'http://127.0.0.1:' + port
const response = await fetch(endpoint + '/json/list')
assert(response.ok, 'WebView2 target discovery ' + response.status)
const pages = (await response.json()).filter((p) =>
  /^https?:\/\/tauri\.localhost(?:\/|$)/i.test(p.url),
)
assert.equal(pages.length, 1, 'Expected one installed Tauri test page')
const url = new URL(pages[0].webSocketDebuggerUrl)
assert(
  url.protocol === 'ws:' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === port,
)
url.hostname = '127.0.0.1'
const ws = new WebSocket(url)
await once(ws, 'open')
const waiting = new Map()
let id = 0
ws.addEventListener('message', ({ data }) => {
  const msg = JSON.parse(data)
  if (msg.method === 'Runtime.bindingCalled' && msg.params.name === '__focusObservation') {
    appendFileSync(
      output + '/dom-input.jsonl',
      JSON.stringify(JSON.parse(msg.params.payload)) + '\n',
    )
  }
  if (waiting.has(msg.id)) {
    waiting.get(msg.id)(msg)
    waiting.delete(msg.id)
  }
})
async function command(method, params = {}) {
  const reply = new Promise((resolve) => waiting.set(++id, resolve))
  ws.send(JSON.stringify({ id, method, params }))
  const msg = await reply
  assert(!msg.error, JSON.stringify(msg.error))
  assert(!msg.result.exceptionDetails, JSON.stringify(msg.result.exceptionDetails))
  return msg.result.result?.value
}
await command('Runtime.enable')
await command('Runtime.addBinding', { name: '__focusObservation' })
function install() {
  const selected = document.querySelector('[role="tab"][aria-selected="true"]')
  if (selected?.getAttribute('aria-label') !== 'B.md') throw Error('Wrong synthetic tab')
  const source = () =>
    document.querySelector('textarea[aria-label="B.md Markdown 源码（完整文件）"]')
  const observe = (event, phase) => {
    const field = source()
    if (!field || !field.isConnected || field.closest('[hidden]')) return
    if (event.type.startsWith('key') && !['Control', 'End'].includes(event.key)) return
    if (event.target !== field && event.target !== document && event.target !== window) return
    window.__focusObservation(
      JSON.stringify({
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
      }),
    )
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
  return true
}
assert.equal(
  await command('Runtime.evaluate', {
    expression: '(' + install.toString() + ')()',
    returnByValue: true,
  }),
  true,
)
ws.addEventListener('close', () => process.exit(0))
writeFileSync(output + '/dom-ready.txt', 'DOM observer attached to synthetic B only')
