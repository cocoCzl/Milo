// Ordinary production frontend; deterministic synthetic IPC, never disk/IME/memory measurements.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output, settle } from './browserHarness.mjs'
const label = process.argv[2]
assert(label && process.env.MILO_OUTLINE_ARTIFACTS)
const scenarios = process.env.MILO_DIRECTORY_SCENARIOS?.split(',') ?? [
  'files-1000',
  'files-10000',
  'mixed',
  'nested',
  'daily',
]
assert(
  scenarios.every((scenario) =>
    ['files-1000', 'files-10000', 'mixed', 'nested', 'daily'].includes(scenario),
  ),
)
const results = []
try {
  for (let round = 0; round < 3; round++)
    for (const scenario of scenarios) {
      const page = await open({
        home: true,
        folder: '/test',
        sidebar: true,
        locale: 'en',
        width: 1280,
        height: 820,
      })
      await page.evaluate((scenario) => {
        const file = (path) => ({
          path,
          name: path.split('/').at(-1),
          isDirectory: false,
          children: [],
        })
        const dir = (path) => ({ ...file(path), isDirectory: true })
        const files = (path, count) =>
          Array.from({ length: count }, (_, i) =>
            file(`${path}/file-${String(i).padStart(5, '0')}.md`),
          )
        const listings = new Map(),
          expanded = new Set(),
          loaded = new Map()
        if (scenario.startsWith('files-'))
          listings.set('/test', files('/test', Number(scenario.split('-')[1])))
        else if (scenario === 'mixed') {
          const dirs = Array.from({ length: 100 }, (_, i) =>
            dir(`/test/dir-${String(i).padStart(3, '0')}`),
          )
          listings.set('/test', [...dirs, ...files('/test', 10000)])
          dirs.forEach((d) => listings.set(d.path, files(d.path, 50)))
        } else if (scenario === 'nested') {
          const groups = Array.from({ length: 10 }, (_, i) => dir(`/test/group-${i}`))
          listings.set('/test', groups)
          groups.forEach((g) => {
            const leaves = Array.from({ length: 10 }, (_, i) => dir(`${g.path}/leaf-${i}`))
            listings.set(g.path, leaves)
            leaves.forEach((l) => listings.set(l.path, files(l.path, 100)))
          })
        } else {
          listings.set('/test', [dir('/test/group'), ...files('/test', 600)])
          listings.set('/test/group', [dir('/test/group/leaf'), ...files('/test/group', 450)])
          listings.set('/test/group/leaf', files('/test/group/leaf', 70))
        }
        window.__miloTreeFixture = {
          listings,
          expanded,
          loaded,
          flat: () => {
            const rows = []
            const walk = (p) => {
              const children = listings.get(p) || [],
                n = loaded.get(p) || 0
              children.slice(0, n).forEach((c) => {
                rows.push(c)
                if (c.isDirectory && expanded.has(c.path)) walk(c.path)
              })
              if (n < children.length) rows.push({ path: `more:${p}`, isDirectory: false })
            }
            walk('/test')
            return rows
          },
        }
        window.__miloOutlineTest.browse = async ({ path, offset = 0, snapshotId }) => {
          const rows = listings.get(path)
          if (!rows) throw Error(`Unknown fixture ${path}`)
          const token = `fixture:${path}`
          if (offset && snapshotId !== token) throw Error('DIRECTORY_SNAPSHOT_STALE: fixture token')
          loaded.set(path, Math.min(rows.length, offset + 200))
          return {
            ...dir(path),
            children: rows.slice(offset, offset + 200),
            snapshotId: token,
            nextOffset: offset + 200 < rows.length ? offset + 200 : null,
          }
        }
        window.__miloTreeStarted = performance.now()
      }, scenario)
      const ready = () =>
        page.waitForFunction(
          () => !document.querySelector('.file-sidebar__listing[aria-busy="true"]'),
        )
      const reveal = async (path) => {
        await page.evaluate((path) => {
          const fixture = window.__miloTreeFixture,
            rows = fixture.flat(),
            index = rows.findIndex((r) => r.path === path)
          if (index < 0) throw Error(`Unreachable fixture ${path}`)
          const tree = document.querySelector('.file-sidebar__tree'),
            body = document.querySelector('.file-sidebar__body')
          const bounds = tree.getBoundingClientRect(),
            base = bounds.top - body.getBoundingClientRect().top + body.scrollTop
          body.scrollTop = Math.max(
            0,
            base + (index / rows.length) * bounds.height - body.clientHeight / 2,
          )
          body.dispatchEvent(new Event('scroll'))
        }, path)
        const row = path.startsWith('more:')
          ? page.locator('.file-sidebar__load-more').nth(
              await page.locator('.file-sidebar__load-more').evaluateAll((buttons) => {
                const body = document.querySelector('.file-sidebar__body').getBoundingClientRect(),
                  center = (body.top + body.bottom) / 2
                return (
                  buttons
                    .map((button, index) => ({
                      index,
                      distance: Math.abs(button.getBoundingClientRect().top - center),
                    }))
                    .sort((a, b) => a.distance - b.distance)[0]?.index ?? 0
                )
              }),
            )
          : page.locator(`.file-sidebar__tree button[title="${path}"]`).first()
        await row.waitFor()
        return row
      }
      const toggle = async (path, value) => {
        const row = await reveal(path)
        const start = performance.now()
        await row.click()
        await page.evaluate(
          ({ path, value }) => {
            if (value) window.__miloTreeFixture.expanded.add(path)
            else window.__miloTreeFixture.expanded.delete(path)
          },
          { path, value },
        )
        await ready()
        await settle(page)
        return performance.now() - start
      }
      await page.getByRole('button', { name: 'Refresh folder', exact: true }).click()
      await ready()
      await settle(page)
      const firstOperableMs = await page.evaluate(
        () => performance.now() - window.__miloTreeStarted,
      )
      const count = await page.evaluate(() => window.__miloTreeFixture.listings.get('/test').length)
      const continuation = []
      if (scenario !== 'daily')
        for (let offset = 200; offset < count; offset += 200) {
          const start = performance.now()
          await page.locator('.file-sidebar__body').evaluate((body) => {
            body.scrollTop = body.scrollHeight
            body.dispatchEvent(new Event('scroll'))
          })
          await page.getByRole('button', { name: 'Load more…', exact: true }).click()
          await ready()
          await settle(page)
          continuation.push(performance.now() - start)
        }
      const pagedMs = await page.evaluate(() => performance.now() - window.__miloTreeStarted)
      const expandMs = [],
        collapseMs = []
      if (scenario === 'mixed')
        for (let i = 0; i < 3; i++) expandMs.push(await toggle(`/test/dir-00${i}`, true))
      if (scenario === 'nested')
        for (let g = 0; g < 10; g++) {
          expandMs.push(await toggle(`/test/group-${g}`, true))
          for (let l = 0; l < 10; l++)
            expandMs.push(await toggle(`/test/group-${g}/leaf-${l}`, true))
        }
      if (scenario === 'daily') {
        expandMs.push(await toggle('/test/group', true))
        expandMs.push(await toggle('/test/group/leaf', true))
        const more = await reveal('more:/test/group')
        const start = performance.now()
        await more.click()
        await ready()
        await settle(page)
        continuation.push(performance.now() - start)
        collapseMs.push(await toggle('/test/group', false))
        const reads = await page.evaluate(() => window.__miloOutlineTest.browseCalls.length)
        expandMs.push(await toggle('/test/group', true))
        assert.equal(
          await page.evaluate(() => window.__miloOutlineTest.browseCalls.length),
          reads,
          'cached collapse/reopen must not reread',
        )
      }
      const lastPath =
        scenario === 'files-1000'
          ? '/test/file-00999.md'
          : scenario === 'nested'
            ? '/test/group-9/leaf-9/file-00099.md'
            : scenario === 'daily'
              ? '/test/group/file-00398.md'
              : '/test/file-09999.md'
      const keyboardStart = performance.now()
      const last = await reveal(lastPath)
      await last.focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      assert.equal(await page.evaluate(() => document.activeElement.title), lastPath)
      const keyboardMs = performance.now() - keyboardStart
      const layout = await page.evaluate(async () => {
        const body = document.querySelector('.file-sidebar__body'),
          tree = document.querySelector('.file-sidebar__tree'),
          scrollMs = []
        for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
          const start = performance.now()
          body.scrollTop = (body.scrollHeight - body.clientHeight) * fraction
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
          scrollMs.push(performance.now() - start)
        }
        return {
          elements: document.querySelector('.file-sidebar').querySelectorAll('*').length,
          renderedRows: tree.querySelectorAll('.file-sidebar__file,.file-sidebar__directory-toggle')
            .length,
          logicalRows: window.__miloTreeFixture.flat().length,
          declaredRows:
            tree.querySelector('[data-row-count]')?.getAttribute('data-row-count') ?? null,
          scrollMs,
        }
      })
      if (layout.declaredRows !== null)
        assert.equal(Number(layout.declaredRows), layout.logicalRows)
      results.push({
        round,
        scenario,
        firstOperableMs,
        pagedMs,
        continuation,
        expandMs,
        collapseMs,
        keyboardMs,
        ...layout,
      })
      console.log(JSON.stringify(results.at(-1)))
      await page.close()
    }
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/tree-${label}.json`,
    JSON.stringify(
      {
        label,
        mode: 'ordinary production Chromium; synthetic 200-entry IPC; 1280x820 light/en/100%; three fresh-page trials/scenario; automated timing includes browser layout; scroll waits two frames, no smoothness claim',
        results,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}
