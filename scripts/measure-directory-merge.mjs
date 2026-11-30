// CPU-only comparison of the exact old expression and the production helper.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

const [phase, destination] = process.argv.slice(2)
assert(['baseline', 'optimized'].includes(phase) && destination)
const original = (previous, incoming) => [
  ...previous,
  ...incoming.filter((child) => !previous.some((existing) => existing.path === child.path)),
]
const merge =
  phase === 'baseline'
    ? original
    : (await import('../src/components/mergeDirectoryPage.ts')).appendDirectoryChildren
const results = []
for (const count of [1000, 10000]) {
  const entries = Array.from({ length: count }, (_, i) => ({
    path: `/test/file-${String(i).padStart(5, '0')}.md`,
    name: `${i}.md`,
    isDirectory: false,
    children: [],
  }))
  const run = () => {
    let previous = entries.slice(0, 200)
    for (let offset = 200; offset < count; offset += 200)
      previous = merge(previous, entries.slice(offset, offset + 200))
    assert.equal(previous.length, count)
    return previous
  }
  run()
  run()
  const batch = count === 1000 ? 20 : 3
  for (let round = 0; round < 3; round++) {
    const start = performance.now()
    for (let i = 0; i < batch; i++) run()
    results.push({ count, round, batch, cumulativeMergeMs: (performance.now() - start) / batch })
  }
}
await writeFile(
  destination,
  JSON.stringify(
    {
      phase,
      mode: 'Node/V8 CPU only; same ordered entries and 200-entry pages; two warmups; three amortized samples; no IPC, React or disk',
      results,
    },
    null,
    2,
  ) + '\n',
)
console.log(results)
