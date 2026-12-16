// Observation ONLY: installed ordinary Release, real IPC and native OS input.
// CDP attachment changes the environment; report it separately from the
// uninstrumented native checks. Never mock a dialog, disk write or user choice.
import assert from 'node:assert/strict'
import { access, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
assert(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true')
const [port, prefix] = process.argv.slice(2)
const observations = []
let browser
try {
  const deadline = Date.now() + 45_000
  let version
  while (Date.now() < deadline) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
      break
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
  assert(version?.webSocketDebuggerUrl, 'Actual WebView2 observation endpoint unavailable')
  browser = await chromium.connectOverCDP(version.webSocketDebuggerUrl)
  const context = browser.contexts()[0]
  const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 30_000 }))
  await page.getByRole('button', { name: 'New document', exact: true }).waitFor()
  await page.exposeFunction('__recordSyntheticSave', (entry) => {
    observations.push({
      ...entry,
      result: entry.result ?? null,
      error: entry.error ?? null,
      observedAt: new Date().toISOString(),
    })
  })
  await page.evaluate(() => {
    const ipc = window.__TAURI_INTERNALS__
    const invoke = ipc.invoke.bind(ipc)
    const relevant =
      /^(plugin:dialog\|(save|message)|inspect_markdown_save_target|write_markdown_document(_safe_v2)?|write_document_export)$/
    ipc.invoke = async (command, args, options) => {
      if (!relevant.test(command)) return invoke(command, args, options)
      try {
        const result = await invoke(command, args, options)
        void window.__recordSyntheticSave({ command, args, result })
        return result
      } catch (error) {
        void window.__recordSyntheticSave({ command, args, error: String(error) })
        throw error
      }
    }
  })
  await writeFile(
    `${prefix}.ready`,
    JSON.stringify({
      version,
      scope: 'read-only IPC observation via CDP; native OS actions; no mocked IPC',
    }),
  )
  const end = Date.now() + 12 * 60_000
  while (Date.now() < end) {
    await writeFile(`${prefix}.json`, JSON.stringify(observations, null, 2))
    try {
      await access(`${prefix}.stop`)
      break
    } catch {
      /* Still observing. */
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  await writeFile(`${prefix}.json`, JSON.stringify(observations, null, 2))
  // Do not Browser.close the attached product. The OS driver quits it normally.
  process.exit(0)
} catch (error) {
  await writeFile(
    `${prefix}.error.json`,
    JSON.stringify({ error: String(error), observations }, null, 2),
  )
  process.exit(1)
}
