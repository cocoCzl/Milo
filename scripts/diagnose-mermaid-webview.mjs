// Instrumented WebView2 observation of the ordinary installed binary.
// Debugging arguments + CDP input: NOT an ordinary native GUI acceptance run.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
assert(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true')
const [executable, document, output] = process.argv.slice(2).map((value) => resolve(value))
await mkdir(output, { recursive: true })
for (const mode of ['baseline', 'flush', 'container']) {
  const child = spawn(executable, [document], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9222',
      WEBVIEW2_USER_DATA_FOLDER: `${process.env.RUNNER_TEMP}/mermaid-measure-profile-${mode}`,
    },
    stdio: 'ignore',
  })
  let browser, page
  const report = {
    mode,
    pid: child.pid,
    scope: 'instrumented ordinary binary; CDP/debugging args, not native GUI acceptance',
  }
  try {
    const deadline = Date.now() + 30_000
    let version
    while (Date.now() < deadline) {
      try {
        const response = await fetch('http://127.0.0.1:9222/json/version')
        version = await response.json()
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
    assert(version?.webSocketDebuggerUrl, 'WebView2 debugging endpoint not ready')
    report.runtime = version
    browser = await chromium.connectOverCDP(version.webSocketDebuggerUrl)
    const context = browser.contexts()[0]
    page = context.pages()[0] ?? (await context.waitForEvent('page'))
    await page.getByRole('button', { name: 'Read', exact: true }).waitFor()
    report.url = page.url()
    await page.evaluate((mode) => {
      const native = SVGGraphicsElement.prototype.getBBox
      window.__mermaidMeasurement = []
      if (mode === 'container') {
        const observer = new MutationObserver(() => {
          for (const root of document.querySelectorAll('body > div[id^="dmilo-diagram-"]'))
            Object.assign(root.style, {
              position: 'fixed',
              top: '0',
              left: '0',
              visibility: 'hidden',
            })
        })
        observer.observe(document.body, { childList: true })
      }
      SVGGraphicsElement.prototype.getBBox = function (...args) {
        const isRoot = this.tagName.toLowerCase() === 'svg' && this.id.startsWith('milo-diagram-')
        if (isRoot && mode === 'flush') this.getBoundingClientRect()
        const box = native.apply(this, args)
        if (isRoot)
          window.__mermaidMeasurement.push({
            box: { x: box.x, y: box.y, width: box.width, height: box.height },
            svgAtMeasurement: this.outerHTML,
            parentStyle: this.parentElement?.getAttribute('style'),
          })
        return box
      }
    }, mode)
    await page.getByRole('button', { name: 'Read', exact: true }).click()
    await page.locator('.code-block-card[data-mermaid=ready] iframe').waitFor()
    const svg = page.frameLocator('.code-block-card[data-mermaid=ready] iframe').locator('svg')
    await svg.waitFor()
    report.samples = await page.evaluate(() => window.__mermaidMeasurement)
    report.diagram = await svg.evaluate((root) => {
      const view = root.viewBox.baseVal
      const group = root.querySelector(':scope > g').getBBox()
      return {
        svg: root.outerHTML,
        viewBox: root.getAttribute('viewBox'),
        group: { x: group.x, y: group.y, width: group.width, height: group.height },
        fits:
          group.x >= view.x &&
          group.y >= view.y &&
          group.x + group.width <= view.x + view.width &&
          group.y + group.height <= view.y + view.height,
      }
    })
    await page.screenshot({ path: `${output}/${mode}.png` })
  } catch (error) {
    report.error = String(error)
    if (page) await page.screenshot({ path: `${output}/${mode}-failure.png` }).catch(() => {})
    throw error
  } finally {
    // This is diagnostic cleanup, not proof of normal product Quit.
    if (browser) await browser.close().catch(() => {})
    const cleanup = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
    report.forcedDiagnosticCleanupExit = cleanup.status
    await writeFile(`${output}/${mode}.json`, JSON.stringify(report, null, 2))
  }
}
