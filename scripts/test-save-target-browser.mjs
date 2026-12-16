// Real App/editors. Native dialog and disk IPC are simulated; native OS
// authorization and filesystem races have separate installed/Rust checks.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output } from './browserHarness.mjs'
const observations = []
try {
  for (const platform of ['MacIntel', 'Win32']) {
    const page = await open({ locale: 'en', platform, content: '# Source A\n' })
    const target =
      platform === 'Win32' ? 'C:\\中文 空格 #%\\B.MARKDOWN' : '/test/中文 空格 #% B.MARKDOWN'
    await page.evaluate((path) => {
      const t = window.__miloOutlineTest
      t.setFile(path, '# Target B\n')
      t.savePath = path
      t.confirmReplacement = () => {
        t.setFile(path, '# External edit while confirming\n')
        return true
      }
      t.command('save-as')
    }, target)
    await page.getByRole('alert').filter({ hasText: 'changed after confirmation' }).waitFor()
    assert.equal(await page.evaluate(() => window.__miloOutlineTest.writes.length), 0)
    await page.getByRole('button', { name: 'Source', exact: true }).click()
    const source = page.getByRole('textbox', {
      name: 'outline-long.md Markdown source (whole file)',
    })
    await source.waitFor({ state: 'visible' })
    assert.equal(await source.inputValue(), '# Source A\n')
    await page.evaluate(() => {
      const t = window.__miloOutlineTest
      t.confirmReplacement = () => true
      t.command('save-as')
    })
    await page.waitForFunction(() => window.__miloOutlineTest.writes.length === 1)
    const record = await page.evaluate(() => ({
      writes: window.__miloOutlineTest.writes,
      confirmations: window.__miloOutlineTest.confirmations,
    }))
    const write = record.writes[0]
    assert.equal(write.path, target)
    assert.equal(write.markdown, '# Source A\n')
    if (platform === 'Win32')
      assert.equal(write.expectedDisk.markdown, '# External edit while confirming\n')
    else assert.equal(write.expectedMarkdown, '# External edit while confirming\n')
    assert(record.confirmations.every((c) => c.message.includes(target)))
    await page.screenshot({ path: `${output}/save-target-${platform}.png` })
    observations.push({ platform, ...record })
    await page.close()

    const invalid = await open({ locale: 'en', platform, content: '# Preserve A\n' })
    await invalid.evaluate(() => {
      window.__miloOutlineTest.savePath = '/test/note.txt'
      window.__miloOutlineTest.command('save-as')
    })
    await invalid.getByRole('alert').filter({ hasText: 'supported extension' }).waitFor()
    assert.equal(await invalid.evaluate(() => window.__miloOutlineTest.writes.length), 0)
    await invalid.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await writeFile(
    `${output}/save-target-browser.json`,
    JSON.stringify({ observations, errors }, null, 2),
  )
  await browser.close()
}
