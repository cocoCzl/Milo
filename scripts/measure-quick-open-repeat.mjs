// Fixed 8,000-file hierarchy; simulated IPC, no injected latency. Not disk timing.
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { open, browser, output } from './browserHarness.mjs'
try {
  const page = await open({
    content: '# Quick Open sample',
    locale: 'en',
    folder: '/test',
    width: 1280,
  })
  await page.evaluate(() => {
    const item = (path, isDirectory) => ({
      path,
      name: path.split('/').at(-1),
      isDirectory,
      children: [],
    })
    window.__quickRepeats = []
    window.__quickIPC = 0
    window.__miloOutlineTest.browse = async ({ path }) => {
      window.__quickIPC++
      const children =
        path === '/test'
          ? Array.from({ length: 80 }, (_, i) =>
              item(`/test/dir-${String(i).padStart(3, '0')}`, true),
            )
          : Array.from({ length: 100 }, (_, i) =>
              item(`${path}/file-${String(i).padStart(3, '0')}.md`, false),
            )
      return { ...item(path, true), children, nextOffset: null }
    }
  })
  const rows = []
  for (let run = 0; run < 3; run++) {
    await page.evaluate(() => {
      const state = (window.__quickObserved = { start: performance.now(), first: null, done: null })
      const observe = () => {
        if (document.querySelector('.quick-open [role=option]')) state.first ??= performance.now()
        if (state.first !== null && !document.querySelector('.quick-open p[role=status]'))
          state.done ??= performance.now()
      }
      state.observer = new MutationObserver(observe)
      state.observer.observe(document.body, { childList: true, subtree: true })
      state.beforeIPC = window.__quickIPC
    })
    await page.keyboard.press('Meta+p')
    await page.waitForFunction(() => window.__quickObserved.done !== null)
    rows.push(
      await page.evaluate(() => {
        const s = window.__quickObserved
        s.observer.disconnect()
        return {
          firstMs: s.first - s.start,
          doneMs: s.done - s.start,
          ipc: window.__quickIPC - s.beforeIPC,
        }
      }),
    )
    await page.keyboard.press('Escape')
  }
  assert(rows.every((r) => r.ipc === 81))
  await writeFile(
    `${output}/quick-open-repeat.json`,
    JSON.stringify(
      {
        sample:
          '80 directories x 100 files, stable names, same page 3 consecutive Cmd+P; no artificial IPC latency',
        scope: 'browser simulated IPC; no native filesystem timing; no forced warmup',
        rows,
      },
      null,
      2,
    ),
  )
  console.log(rows)
  await page.close()
} finally {
  await browser.close()
}
