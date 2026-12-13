// Read-only generation evidence. The instrumented browser is not native GUI/PDF acceptance.
import { writeFile } from 'node:fs/promises'
import { open, browser, output } from './browserHarness.mjs'
const observations = []
const production = process.env.MILO_MERMAID_PRODUCTION === 'true'
try {
  for (const mode of ['baseline', 'flush', 'container']) {
    const page = await open({
      content: '# Mermaid measurement\n\n```mermaid\nflowchart LR; A[Start]-->B[End]\n```\n',
      locale: 'en',
    })
    await page.locator('.milkdown-editor[aria-busy="false"]').waitFor()
    const result = await page.evaluate(
      async ({ mode, production }) => {
        const native = SVGGraphicsElement.prototype.getBBox
        const samples = []
        const observer = new MutationObserver(() => {
          for (const root of document.querySelectorAll('body > div[id^="dmilo-diagram-"]'))
            Object.assign(root.style, {
              position: 'fixed',
              top: '0',
              left: '0',
              visibility: 'hidden',
            })
        })
        if (mode === 'container') observer.observe(document.body, { childList: true })
        SVGGraphicsElement.prototype.getBBox = function (...args) {
          const isRoot = this.tagName.toLowerCase() === 'svg' && this.id.startsWith('milo-diagram-')
          if (isRoot && mode === 'flush') this.getBoundingClientRect()
          const box = native.apply(this, args)
          if (isRoot)
            samples.push({
              box: { x: box.x, y: box.y, width: box.width, height: box.height },
              svgAtMeasurement: this.outerHTML,
              parent: this.parentElement?.outerHTML.slice(0, 500),
              fonts: document.fonts.status,
            })
          return box
        }
        try {
          let svg
          if (production) {
            // Exercise the actual compiled Read path; no /src import is served
            // by vite preview. Reading srcdoc avoids crossing the opaque iframe.
            const preview = new Promise((resolve, reject) => {
              const timeout = setTimeout(() => {
                ready.disconnect()
                reject(new Error('Compiled Read Mermaid did not mount'))
              }, 30_000)
              const ready = new MutationObserver(() => {
                const frame = document.querySelector('[data-mermaid=ready] iframe')
                if (frame) {
                  clearTimeout(timeout)
                  ready.disconnect()
                  resolve(frame.getAttribute('srcdoc'))
                }
              })
              ready.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['data-mermaid'],
              })
            })
            Array.from(document.querySelectorAll('button'))
              .find((button) => button.textContent === 'Read')
              .click()
            const html = await preview
            svg = new DOMParser().parseFromString(html, 'text/html').querySelector('svg').outerHTML
          } else {
            const { renderMermaid } = await import('/src/editor/milkdown/mermaidPreview.ts')
            svg = await renderMermaid('flowchart LR; A[Start]-->B[End]', 'light')
          }
          const frame = document.createElement('div')
          frame.innerHTML = svg
          document.body.append(frame)
          const root = frame.querySelector('svg')
          const view = root.viewBox.baseVal
          const group = native.call(root.querySelector(':scope > g'))
          const result = {
            userAgent: navigator.userAgent,
            mode,
            production,
            samples,
            svg,
            width: root.getAttribute('width'),
            height: root.getAttribute('height'),
            viewBox: root.getAttribute('viewBox'),
            foreignObjectCount: root.querySelectorAll('foreignObject').length,
            group: { x: group.x, y: group.y, width: group.width, height: group.height },
            fits:
              group.x >= view.x &&
              group.y >= view.y &&
              group.x + group.width <= view.x + view.width &&
              group.y + group.height <= view.y + view.height,
          }
          frame.remove()
          return result
        } finally {
          SVGGraphicsElement.prototype.getBBox = native
          observer.disconnect()
        }
      },
      { mode, production },
    )
    observations.push(result)
    await writeFile(`${output}/mermaid-${mode}.svg`, result.svg)
    if (production) await page.screenshot({ path: `${output}/mermaid-${mode}.png` })
    await page.close()
  }
  await writeFile(
    `${output}/mermaid-measurements.json`,
    JSON.stringify(
      {
        platform: process.platform,
        scope: 'instrumented browser generation; not installed app or system PDF',
        observations,
      },
      null,
      2,
    ),
  )
  console.log(
    observations.map(({ mode, viewBox, group, fits }) => ({ mode, viewBox, group, fits })),
  )
} finally {
  await browser.close()
}
