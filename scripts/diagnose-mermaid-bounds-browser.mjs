// Read-only generation evidence. The instrumented browser is not native GUI/PDF acceptance.
import { writeFile } from 'node:fs/promises'
import { open, browser, output } from './browserHarness.mjs'
const observations = []
try {
  for (const flush of [false, true]) {
    const page = await open({ content: '# Mermaid measurement\n', locale: 'en' })
    await page.locator('.milkdown-editor[aria-busy="false"]').waitFor()
    const result = await page.evaluate(async (flush) => {
      const { renderMermaid } = await import('/src/editor/milkdown/mermaidPreview.ts')
      const native = SVGGraphicsElement.prototype.getBBox
      const samples = []
      SVGGraphicsElement.prototype.getBBox = function (...args) {
        const isRoot = this.tagName.toLowerCase() === 'svg' && this.id.startsWith('milo-diagram-')
        if (isRoot && flush) this.getBoundingClientRect()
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
        const svg = await renderMermaid('flowchart LR; A[Start]-->B[End]', 'light')
        const frame = document.createElement('div')
        frame.innerHTML = svg
        document.body.append(frame)
        const root = frame.querySelector('svg')
        const view = root.viewBox.baseVal
        const group = native.call(root.querySelector(':scope > g'))
        const result = {
          userAgent: navigator.userAgent,
          flush,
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
      }
    }, flush)
    observations.push(result)
    await writeFile(`${output}/mermaid-${flush ? 'layout-flush' : 'baseline'}.svg`, result.svg)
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
    observations.map(({ flush, viewBox, group, fits }) => ({ flush, viewBox, group, fits })),
  )
} finally {
  await browser.close()
}
