// Real App/editors. Native dialog and disk IPC are simulated; native OS
// authorization and filesystem races have separate installed/Rust checks.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { open, browser, errors, output } from './browserHarness.mjs'
// Keep the event trace on this one synthetic page. In particular, a failed
// IPC call has no entry in writes and an error banner says nothing about
// which document/paragraph received insertText.
function observeInput() {
  const t = window.__miloOutlineTest
  const ids = new WeakMap()
  let next = 0
  const id = (node) => {
    if (!node) return null
    if (!ids.has(node)) ids.set(node, ++next)
    return ids.get(node)
  }
  t.timeline = []
  t.snapshot = () => {
    const tab = document.querySelector('[role=tab][aria-selected=true]')
    const sel = getSelection()
    const active = document.activeElement
    const editors = [...document.querySelectorAll('.ProseMirror')].filter(
      (el) => el.getClientRects().length && getComputedStyle(el).visibility === 'visible',
    )
    const editor = editors.length === 1 ? editors[0] : null
    const p = editor?.lastElementChild
    let prefix = null
    if (p?.tagName === 'P' && sel.isCollapsed && p.contains(sel.anchorNode)) {
      const range = document.createRange()
      range.selectNodeContents(p)
      range.setEnd(sel.anchorNode, sel.anchorOffset)
      prefix = range.toString()
    }
    return {
      ms: performance.now(),
      path: tab?.title,
      panel: tab?.getAttribute('aria-controls'),
      active: { id: id(active), tag: active?.tagName, className: active?.className },
      editors: editors.map((el) => ({
        id: id(el),
        panel: el.closest('[role=tabpanel]')?.id,
        ready: !!el.closest('.milkdown-editor[aria-busy=false]') && el.isContentEditable,
        dom: el.innerText,
        model: el.pmViewDesc?.node?.toJSON(),
      })),
      selection: {
        anchor: [sel.anchorNode?.parentElement?.tagName, sel.anchorOffset],
        focus: [sel.focusNode?.parentElement?.tagName, sel.focusOffset],
        text: sel.toString(),
        prefix,
      },
      attempts: t.writeAttempts.length,
    }
  }
  t.note = (stage) => t.timeline.push({ stage, ...t.snapshot() })
  t.onWriteAttempt = () => t.note('write-attempt')
  for (const type of ['focusin', 'click', 'selectionchange', 'keydown', 'beforeinput', 'input'])
    document.addEventListener(type, () => t.note(type), true)
}

async function waitForBody(page, path, editorId) {
  const state = await page.waitForFunction(
    ({ path, editorId }) => {
      const s = window.__miloOutlineTest.snapshot()
      const [editor] = s.editors
      const blocks = editor?.model?.content
      if (
        s.path !== path ||
        s.editors.length !== 1 ||
        !editor.ready ||
        !s.panel ||
        editor.panel !== s.panel ||
        blocks?.[0]?.content?.[0]?.text !== 'Beta' ||
        blocks?.[1]?.content?.[0]?.text !== 'Origin-B'
      )
        return false
      if (
        editorId &&
        (editor.id !== editorId || s.active.id !== editor.id || s.selection.prefix !== 'Origin-B')
      )
        return false
      return editor.id
    },
    { path, editorId },
  )
  return state.jsonValue()
}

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

    // Real visual editor, with a simulated filesystem and unchanged watcher
    // notification. An error banner alone cannot establish retained edits.
    const dirty = await open({ platform, home: true, width: 1024, height: 768 })
    let passed = false
    await dirty.evaluate(observeInput)
    try {
      const base = platform === 'Win32' ? 'C:\\合成\\' : '/test/'
      const a = base + 'A.md'
      const b = base + 'B.md'
      await dirty.evaluate(
        ({ a, b }) => {
          const t = window.__miloOutlineTest
          t.setFile(a, '# Alpha\n\nOrigin-A')
          t.setFile(b, '# Beta\n\nOrigin-B')
          t.writeError = 'Could not replace Markdown file safely: Access denied (os error 5)'
          t.onWatch = ({ onEvent }) => {
            t.notifyB = () => onEvent.onmessage({ paths: [b] })
          }
          t.open(b)
        },
        { a, b },
      )
      const active = dirty.locator('[role="tab"][aria-selected="true"]')
      const body = dirty.locator('[role=tabpanel]:visible .ProseMirror:visible p').last()
      const editorId = await waitForBody(dirty, b)
      await dirty.evaluate(() => window.__miloOutlineTest.note('ready'))
      await body.click()
      await dirty.keyboard.press('End')
      await waitForBody(dirty, b, editorId)
      await dirty.evaluate(() => window.__miloOutlineTest.note('before-text'))
      await dirty.keyboard.insertText(' DIRTY-2')
      await dirty.evaluate(() => window.__miloOutlineTest.note('after-text'))
      const failure = dirty.getByRole('alert').filter({ hasText: 'os error 5' })
      await failure.waitFor()
      const checkDirty = async (stage) => {
        const { editors, writeAttempts } = await dirty.evaluate((stage) => {
          const t = window.__miloOutlineTest
          t.note(stage)
          return { editors: t.timeline.at(-1).editors, writeAttempts: t.writeAttempts }
        }, stage)
        assert.equal(editors.length, 1)
        if (stage === 'failure-visible') assert.equal(editors[0].id, editorId)
        assert.equal(editors[0].model.content[1].content[0].text, 'Origin-B DIRTY-2')
        assert.ok(writeAttempts.length)
        for (const attempt of writeAttempts) {
          assert.equal(attempt.path, b)
          assert.equal(attempt.markdown, '# Beta\n\nOrigin-B DIRTY-2\n')
        }
        assert.equal(await active.getAttribute('title'), b)
        assert.equal(await body.innerText(), 'Origin-B DIRTY-2')
        assert.equal(await failure.isVisible(), true)
        assert.deepEqual(await dirty.evaluate(() => window.__miloOutlineTest.writes), [])
      }
      await checkDirty('failure-visible')
      await dirty.getByRole('button', { name: '新建文档', exact: true }).focus()
      const reads = await dirty.evaluate(() => {
        const t = window.__miloOutlineTest
        t.writeError = false
        const before = t.reads.length
        t.notifyB()
        return before
      })
      await dirty.waitForFunction((n) => window.__miloOutlineTest.reads.length > n, reads)
      await body.click()
      await checkDirty('after-watcher')
      await dirty.evaluate((path) => window.__miloOutlineTest.open(path), a)
      await dirty.waitForFunction(
        (path) => document.querySelector('[aria-selected="true"]')?.title === path,
        a,
      )
      await dirty.getByText('Origin-A', { exact: true }).waitFor()
      await dirty.evaluate((path) => {
        const t = window.__miloOutlineTest
        t.savePath = path
        t.command('save-as')
      }, b)
      await dirty
        .getByRole('alert')
        .filter({ hasText: 'destination is open in another tab' })
        .waitFor()
      await dirty.getByRole('tab', { name: 'B.md', exact: true }).click()
      await checkDirty('back-to-b')
      assert.equal(
        await dirty.evaluate(() => window.__miloOutlineTest.confirmations?.length ?? 0),
        0,
      )
      passed = true
    } finally {
      const trace = await dirty.evaluate(() => {
        const t = window.__miloOutlineTest
        t.note('final')
        return { timeline: t.timeline, writeAttempts: t.writeAttempts, writes: t.writes }
      })
      await writeFile(`${output}/input-${platform}.json`, JSON.stringify(trace, null, 2))
      await dirty.screenshot({
        path: `${output}/${passed ? 'failed-save-retained' : 'input-failure'}-${platform}.png`,
      })
      await dirty.close()
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await writeFile(
    `${output}/save-target-browser.json`,
    JSON.stringify({ observations, errors }, null, 2),
  )
  await browser.close()
}
