// Persist UI-confirmed results, never infer them from process termination.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
const [reviewPath, run, raw] = process.argv.slice(2)
if (
  !reviewPath ||
  !/^(baseline|optimized)-(restore|visit|edit|tools)-(1|5|20)-r[123]$/.test(run ?? '') ||
  !raw
)
  throw new Error('Usage: REVIEW_DIRECTORY BUILD-SCENARIO-COUNT-rN ACTIONS_JSON')
const root = `${resolve(reviewPath)}/runs/${run}`
const actions = JSON.parse(raw)
const [, scenario, count] = run.split('-')
if (
  actions.uiVerified !== true ||
  actions.closed !== Number(count) ||
  actions.harnessVersion !== 'shared-object-v1' ||
  !Number.isFinite(actions.closedEpochMs) ||
  actions.closeStartEpochMs >= actions.closedEpochMs ||
  actions.actionsEndEpochMs > actions.closeStartEpochMs
)
  throw new Error('Missing or inconsistent explicit UI verification')
const runner = JSON.parse(await readFile(`${root}/runner.json`, 'utf8'))
if (!runner.singleTestAppGuard) throw new Error('Requires single-app guard')
const manifest = JSON.parse(await readFile(`${root}/fixtures.json`, 'utf8'))
const checks = []
for (const fixture of manifest) {
  const bytes = await readFile(fixture.path)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== fixture.sha256) throw new Error(`Disk differs after undo: ${fixture.path}`)
  checks.push({ path: fixture.path, sha256, verified: true })
}
await writeFile(`${root}/disk-undo-checks.json`, JSON.stringify(checks, null, 2), { flag: 'wx' })
await writeFile(
  `${root}/actions.json`,
  JSON.stringify(
    {
      ...actions,
      run,
      scenario,
      tabs: Number(count),
      diskAllOriginalSHA256: true,
    },
    null,
    2,
  ),
  { flag: 'wx' },
)
console.log(`Recorded ${run}: UI closed ${count} tabs; all ${checks.length} fixture hashes match`)
