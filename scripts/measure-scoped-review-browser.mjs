// Focused development-browser probes. Native IPC and native performance are not measured.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { open, browser, output, errors } from './browserHarness.mjs'
const results = {
  engine: process.env.MILO_BROWSER ?? 'chromium',
  environment: 'Vite development browser; synthetic DOM/IPC; no native performance claim',
}
try {
  const page = await open({ content: '# Measurement\n', locale: 'en' })
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  const text = '甲甲甲甲 a b c d e f\n'.repeat(40000)
  results.sourceSample = {
    utf16: text.length,
    utf8: Buffer.byteLength(text),
    sha256: createHash('sha256').update(text).digest('hex'),
    query: '甲',
    matches: 160000,
  }
  results.source = await page.evaluate(async (text) => {
    const { literalPattern } = await import('/src/editor/milkdown/documentFindMatches.ts')
    const { revealSourceMatch } = await import('/src/editor/source/revealSourceMatch.ts')
    const times = (fn, count) =>
      Array.from({ length: count }, () => {
        const start = performance.now()
        fn()
        return performance.now() - start
      })
    let matches
    const scanCountMs = times(() => {
      let count = 0
      for (const m of text.matchAll(literalPattern('甲', true))) count += !!m
      if (count !== 160000) throw new Error('Count mismatch')
    }, 10)
    const scanAndAllocateMs = times(() => {
      matches = Array.from(text.matchAll(literalPattern('甲', true)), (m) => ({
        from: m.index,
        to: m.index + m[0].length,
      }))
    }, 10)
    const backwardCopyReverseFindMs = times(() => {
      const match = [...matches].reverse().find((m) => m.from < text.length - 10)
      if (!match) throw new Error('Missing backward result')
    }, 30)
    const backwardCopyReverseOnlyMs = times(() => {
      const reversed = [...matches].reverse()
      if (reversed.length !== 160000) throw new Error('Missing copied entries')
    }, 30)
    const field = document.querySelector('.source-editor:not([hidden]) textarea')
    field.value = text
    field.getBoundingClientRect()
    const layoutProbeMs = [],
      revealMs = []
    const originalRange = Range.prototype.getClientRects
    Range.prototype.getClientRects = function (...args) {
      const start = performance.now()
      const value = originalRange.apply(this, args)
      layoutProbeMs.push(performance.now() - start)
      return value
    }
    const original = Element.prototype.getClientRects
    Element.prototype.getClientRects = function (...args) {
      const start = performance.now()
      const value = original.apply(this, args)
      if (this.tagName === 'SPAN' && this.parentElement?.getAttribute('aria-hidden') === 'true')
        layoutProbeMs.push(performance.now() - start)
      return value
    }
    try {
      for (let i = 0; i < 20; i++) {
        const match = matches[i % 2 ? 100 + i : matches.length - 100 - i]
        const start = performance.now()
        revealSourceMatch(field, match.from, match.to)
        revealMs.push(performance.now() - start)
      }
    } finally {
      Element.prototype.getClientRects = original
      Range.prototype.getClientRects = originalRange
    }
    return {
      scanCountMs,
      scanAndAllocateMs,
      allocatedMatchObjectsPerScan: matches.length,
      backwardCopyReverseFindMs,
      backwardCopyReverseOnlyMs,
      copiedReferencesPerPrevious: matches.length,
      revealMs,
      layoutProbeMs,
      explanation:
        'getClientRects includes synchronous mirror layout; reveal includes style/width validation, mirror creation or reuse, layout, scrolling and transient cleanup. First jump remains included. These are isolated current functions, not end-to-end native key latency.',
    }
  }, text)
  // Resolve the exact optimized Mermaid module imported by the production queue.
  const transformed = await (
    await page.request.get(new URL('/src/editor/milkdown/mermaidPreview.ts', page.url()).href)
  ).text()
  const mermaidUrl = transformed.match(/import\(["']([^"']*mermaid[^"']*)["']\)/)?.[1]
  assert(mermaidUrl, 'Vite Mermaid import path must be observable')
  results.mermaid = await page.evaluate(async (mermaidUrl) => {
    const { renderMermaid, createMermaidPreview } =
      await import('/src/editor/milkdown/mermaidPreview.ts')
    const mermaid = (await import(mermaidUrl)).default
    await renderMermaid('flowchart LR; Warm-->Ready', 'light')
    const original = mermaid.render
    const originalInitialize = mermaid.initialize
    let renderTheme
    mermaid.initialize = (config) => {
      renderTheme = config.theme
      return originalInitialize.call(mermaid, config)
    }
    const sample =
      'flowchart LR\n' + Array.from({ length: 18 }, (_, i) => `N${i}-->N${i + 1}`).join('\n')
    const hash = [
      ...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sample))),
    ]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    const runs = []
    try {
      for (const mode of ['theme', 'exit-read', 'close'])
        for (let repeat = 0; repeat < 3; repeat++) {
          const shell = document.createElement('div')
          shell.className = 'app-shell'
          shell.dataset.theme = 'light'
          const editor = document.createElement('div')
          shell.append(editor)
          document.body.append(shell)
          const calls = []
          const previews = []
          const state = { read: true }
          let current = 'old'
          mermaid.render = async (...args) => {
            const call = {
              generation: current,
              source: args[1],
              theme: renderTheme,
              started: performance.now(),
            }
            calls.push(call)
            try {
              return await original.apply(mermaid, args)
            } finally {
              call.completed = performance.now()
            }
          }
          for (let i = 0; i < 6; i++) {
            const card = document.createElement('div')
            editor.append(card)
            previews.push(
              createMermaidPreview(card, editor, () => ({
                source: sample,
                language: 'mermaid',
                read: state.read,
              })),
            )
          }
          // Invalidate synchronously before any queued callback can start.
          const invalidated = performance.now()
          if (mode === 'theme') shell.dataset.theme = 'dark'
          else if (mode === 'exit-read') state.read = false
          else previews.forEach((p) => p.destroy())
          if (mode !== 'close') previews.forEach((p) => p.update())
          const newQueued = performance.now()
          // Queue marker uses the same queue; once it finishes all earlier tasks finished.
          current = 'after-invalidation'
          await renderMermaid('flowchart LR; New-->Task', 'light')
          const marker = calls.find((call) => call.source === 'flowchart LR; New-->Task')
          const oldStartsAfterInvalidation = calls.filter(
            (c) => c.source === sample && c.theme === 'default' && c.started >= invalidated,
          ).length
          runs.push({
            mode,
            repeat,
            oldTasks: 6,
            oldStartsAfterInvalidation,
            markerWaitMs: marker.started - newQueued,
            firstFreshThemeWaitMs:
              mode === 'theme'
                ? calls.find((c) => c.source === sample && c.theme === 'dark').started - newQueued
                : null,
            markerRenderMs: marker.completed - marker.started,
            calls: calls.length,
          })
          previews.forEach((p) => p.destroy())
          shell.remove()
        }
    } finally {
      mermaid.render = original
      mermaid.initialize = originalInitialize
    }
    return {
      sample: { diagramsPerBatch: 6, edgesPerDiagram: 18, sha256: hash },
      runs,
      explanation:
        'All six old tasks invalidated before queue start. Start is entry into Mermaid.render; marker wait includes old jobs (and fresh theme jobs in theme case). Old default-theme renders are counted by actual render entry. Running render interruption is not tested or implemented.',
    }
  }, mermaidUrl)
  await page.close()
  assert.deepEqual(errors, [])
  await writeFile(`${output}/scoped-performance.json`, JSON.stringify(results, null, 2))
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  console.log(
    JSON.stringify(
      {
        engine: results.engine,
        sample: results.sourceSample,
        sourceMedians: Object.fromEntries(
          Object.entries(results.source)
            .filter(([, v]) => Array.isArray(v))
            .map(([k, v]) => [k, median(v)]),
        ),
        mermaid: results.mermaid,
      },
      null,
      2,
    ),
  )
} finally {
  await browser.close()
}
