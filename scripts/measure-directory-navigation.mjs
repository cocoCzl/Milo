// Ordinary production frontend + synthetic paged IPC. No disk timing or memory claims.
// Usage: MILO_TEST_URL=http://127.0.0.1:1420 MILO_OUTLINE_ARTIFACTS=... node scripts/measure-directory-navigation.mjs LABEL
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output, settle } from './browserHarness.mjs'

const label = process.argv[2]
assert(label, 'Supply a build label and an explicit artifact directory')
assert(process.env.MILO_OUTLINE_ARTIFACTS)
const scenarios = process.env.MILO_DIRECTORY_SCENARIOS?.split(',') ?? [
  'files-1000',
  'files-10000',
  'mixed',
  'nested',
]
assert(
  scenarios.every((scenario) =>
    ['files-1000', 'files-10000', 'mixed', 'nested'].includes(scenario),
  ),
)
const results = []
try {
  for (let round = 0; round < 3; round++) {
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
        const listings = new Map()
        if (scenario.startsWith('files-'))
          listings.set('/test', files('/test', Number(scenario.split('-')[1])))
        else if (scenario === 'mixed') {
          const directories = Array.from({ length: 100 }, (_, i) =>
            dir(`/test/dir-${String(i).padStart(3, '0')}`),
          )
          listings.set('/test', [...directories, ...files('/test', 10000)])
          for (const directory of directories)
            listings.set(directory.path, files(directory.path, 50))
        } else {
          const groups = Array.from({ length: 10 }, (_, i) => dir(`/test/group-${i}`))
          listings.set('/test', groups)
          for (const group of groups) {
            const leaves = Array.from({ length: 10 }, (_, i) => dir(`${group.path}/leaf-${i}`))
            listings.set(group.path, leaves)
            for (const leaf of leaves) listings.set(leaf.path, files(leaf.path, 100))
          }
        }
        window.__miloOutlineTest.browse = async ({ path, offset = 0, snapshotId }) => {
          const children = listings.get(path)
          if (!children) throw new Error(`Unknown synthetic directory: ${path}`)
          const token = `fixture:${path}`
          if (offset && snapshotId !== token)
            throw new Error('DIRECTORY_SNAPSHOT_STALE: fixture token')
          return {
            ...dir(path),
            children: children.slice(offset, offset + 200),
            snapshotId: token,
            nextOffset: offset + 200 < children.length ? offset + 200 : null,
          }
        }
        window.__miloDirectoryStarted = performance.now()
      }, scenario)
      await page.getByRole('button', { name: 'Refresh folder', exact: true }).click()
      const ready = () =>
        page.waitForFunction(
          () =>
            document.querySelector('.file-sidebar__listing')?.getAttribute('aria-busy') === 'false',
        )
      await ready()
      let pages = 1
      while (await page.getByRole('button', { name: 'Load more…', exact: true }).count()) {
        await page.getByRole('button', { name: 'Load more…', exact: true }).click()
        await ready()
        pages++
      }
      await settle(page)
      const pagedMs = await page.evaluate(() => performance.now() - window.__miloDirectoryStarted)
      const expansionStart = performance.now()
      let expanded = 0
      if (scenario === 'mixed') {
        for (let i = 0; i < 3; i++) {
          await page.locator(`.file-sidebar__directory-toggle[title="/test/dir-00${i}"]`).click()
          await page
            .locator(`.file-sidebar__file[title="/test/dir-00${i}/file-00049.md"]`)
            .waitFor()
          expanded++
        }
      } else if (scenario === 'nested') {
        while (
          await page.locator('.file-sidebar__directory-toggle[aria-expanded="false"]').count()
        ) {
          await page
            .locator('.file-sidebar__directory-toggle[aria-expanded="false"]')
            .first()
            .click()
          await page.waitForFunction(
            () => !document.querySelector('.file-sidebar__listing[aria-busy="true"]'),
          )
          expanded++
        }
        assert.equal(expanded, 110)
      }
      await settle(page)
      const expansionMs = performance.now() - expansionStart
      const layout = await page.evaluate(async () => {
        const body = document.querySelector('.file-sidebar__body')
        const scrollMs = []
        for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
          const start = performance.now()
          body.scrollTop = (body.scrollHeight - body.clientHeight) * fraction
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          )
          scrollMs.push(performance.now() - start)
        }
        return {
          elements: document.querySelector('.file-sidebar').querySelectorAll('*').length,
          fileRows: document.querySelectorAll('.file-sidebar__file').length,
          directoryRows: document.querySelectorAll('.file-sidebar__directory-toggle').length,
          scrollMs,
          scrollTop: body.scrollTop,
        }
      })
      const keyboardStart = performance.now()
      if (scenario === 'mixed') assert.equal(layout.fileRows, 10150)
      if (scenario === 'nested') assert.equal(layout.fileRows, 10000)
      const lastPath =
        scenario === 'files-1000'
          ? '/test/file-00999.md'
          : scenario === 'nested'
            ? '/test/group-9/leaf-9/file-00099.md'
            : '/test/file-09999.md'
      if (scenario.startsWith('files-')) {
        await page.locator('.file-sidebar__windowed-files button').first().focus()
        await page.keyboard.press('End')
      } else await page.locator(`.file-sidebar__file[title="${lastPath}"]`).focus()
      assert.equal(await page.evaluate(() => document.activeElement.title), lastPath)
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      assert.equal(await page.evaluate(() => document.activeElement.title), lastPath)
      const keyboardMs = performance.now() - keyboardStart
      results.push({
        round,
        scenario,
        pages,
        expanded,
        pagedMs,
        expansionMs,
        keyboardMs,
        ...layout,
      })
      console.log(JSON.stringify(results.at(-1)))
      await page.close()
    }
  }
  assert.deepEqual(errors, [])
  await writeFile(
    `${output}/navigation-${label}.json`,
    JSON.stringify(
      {
        label,
        mode: 'ordinary Vite production; synthetic IPC; 200 entries/page; 1280x820; English/light/100%; fresh page per trial; three rounds; automation and browser layout included',
        results,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}
