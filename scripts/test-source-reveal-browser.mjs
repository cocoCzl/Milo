import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output } from './browserHarness.mjs'
try {
  const page = await open({ content: '# Source geometry\n', locale: 'en' })
  // SourceLoader mounts its lazy module after the mode button responds. Hold
  // that request in the targeted regression to prove click completion alone
  // does not imply the textarea exists, on either browser engine.
  let releaseModule
  let moduleRequested
  const gate = new Promise((resolve) => (releaseModule = resolve))
  const requested = new Promise((resolve) => (moduleRequested = resolve))
  if (process.env.MILO_SOURCE_MODULE_GATE === '1')
    await page.route(/\/src\/editor\/source\/SourceEditor\.tsx(?:\?|$)/, async (route) => {
      moduleRequested()
      await gate
      await route.continue()
    })
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  const panel = page.getByRole('tabpanel', { name: 'outline-long.md', exact: true })
  const source = panel.getByRole('textbox', {
    name: 'outline-long.md Markdown source (whole file)',
    exact: true,
  })
  if (process.env.MILO_SOURCE_MODULE_GATE === '1') {
    await requested
    const loading = await panel.evaluate((node) => ({
      textareaMounted: !!node.querySelector('textarea'),
      status: node.querySelector('[role=status]')?.textContent,
    }))
    await writeFile(`${output}/source-module-gate.json`, JSON.stringify(loading, null, 2))
    assert.equal(loading.textareaMounted, false)
    assert(loading.status)
    releaseModule()
  }
  for (const width of [720, 1280]) {
    await page.setViewportSize({ width, height: 750 })
    await source.waitFor({ state: 'visible' })
    assert.equal(await source.count(), 1)
    const results = await source.evaluate(async (field) => {
      if (!(field instanceof HTMLTextAreaElement) || !field.isConnected)
        throw new Error('Expected a mounted Source textarea')
      if (field.closest('[hidden]') || field.clientWidth === 0 || field.clientHeight === 0)
        throw new Error('Source textarea must be visible before measuring geometry')
      const { revealSourceMatch, disposeSourceMatchMirror } =
        await import('/src/editor/source/revealSourceMatch.ts')
      const checks = []
      for (const zoom of [1, 1.4])
        for (const font of ['16px', '24px'])
          for (const text of [
            '中文内容与标点。软换行 '.repeat(2200) + '定位目标',
            '超长没有空格的中文行'.repeat(3000) + '定位目标',
            '中文\talpha\n'.repeat(1500) + '定位目标\n',
          ]) {
            document.querySelector('.app-shell').style.zoom = String(zoom)
            field.style.fontSize = font
            field.style.fontFamily = font === '16px' ? 'monospace' : 'serif'
            field.value = text
            const positions = [text.indexOf('定位目标'), 0, text.indexOf('定位目标')]
            for (const from of positions) {
              const to = from + (from ? 4 : 2)
              field.setSelectionRange(from, to)
              const before = field.value
              revealSourceMatch(field, from, to)
              // Independent span-based reference pays the old full-layout cost once
              // per assertion; compare its actual match geometry to textarea scroll.
              const style = getComputedStyle(field),
                ref = document.createElement('div')
              for (const name of [
                'font-family',
                'font-size',
                'font-style',
                'font-weight',
                'line-height',
                'letter-spacing',
                'word-spacing',
                'text-indent',
                'text-transform',
                'text-align',
                'tab-size',
                'direction',
                'padding-top',
                'padding-bottom',
                'padding-left',
                'padding-right',
              ])
                ref.style.setProperty(name, style.getPropertyValue(name))
              Object.assign(ref.style, {
                position: 'fixed',
                top: '0',
                left: '0',
                visibility: 'hidden',
                boxSizing: 'border-box',
                width: `${field.clientWidth}px`,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'break-word',
              })
              const marker = document.createElement('span')
              marker.textContent = text.slice(from, to)
              ref.append(text.slice(0, from), marker, text.slice(to))
              field.parentElement.append(ref)
              const box = ref.getBoundingClientRect(),
                rect = marker.getClientRects()[0]
              const scale = box.width / field.clientWidth || 1
              const top = (rect.top - box.top) / scale,
                height = rect.height / scale
              checks.push({
                visible:
                  top >= field.scrollTop - 2 &&
                  top + height <= field.scrollTop + field.clientHeight + 2,
                top,
                scroll: field.scrollTop,
                height: field.clientHeight,
                zoom,
                font,
              })
              ref.remove()
              if (
                field.value !== before ||
                field.selectionStart !== from ||
                field.selectionEnd !== to
              )
                throw new Error('Source content/selection changed')
              if (document.querySelectorAll('[data-source-match-mirror]').length !== 1)
                throw new Error('Unbounded mirror count')
            }
          }
      disposeSourceMatchMirror(field)
      return checks
    })
    assert.deepEqual(
      results.filter((r) => !r.visible),
      [],
      `geometry at width ${width}`,
    )
  }
  await page.keyboard.press('Meta+f')
  await page.getByRole('textbox', { name: 'Find in document', exact: true }).fill('中文')
  await page.getByRole('button', { name: 'Next match', exact: true }).click()
  assert.equal(await page.locator('[data-source-match-mirror]').count(), 1)
  await page.getByRole('textbox', { name: 'Find in document', exact: true }).press('Escape')
  await page.waitForFunction(
    () => document.querySelectorAll('[data-source-match-mirror]').length === 0,
  )
  await page.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS Source Range geometry: Chinese, soft wrap, long lines, fonts/zoom/width changes; selection/content and disposal',
  )
} finally {
  await browser.close()
}
