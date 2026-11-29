// Sequential independent app launches; UI work is deliberately external.
// No injected WebView hooks, GC commands, view recreation or UI automation.
import { spawn, execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdir, access } from 'node:fs/promises'
import { resolve } from 'node:path'
const root = resolve(process.argv[2] ?? '')
if (!process.argv[2]) throw new Error('Usage: REVIEW_DIRECTORY')
await mkdir(root, { recursive: true })
const runs = []
for (const count of [20, 5, 1])
  for (const scenario of ['visit', 'edit', 'tools', 'restore'])
    for (const repeat of [1, 2, 3])
      for (const build of ['baseline', 'optimized'])
        runs.push(`${build}-${scenario}-${count}-r${repeat}`)
await writeFile(
  `${root}/plan.json`,
  JSON.stringify(
    {
      runs,
      sequential: true,
      repeats: 3,
      count: [1, 5, 20],
      operations: {
        restore:
          'Only active tab is restored; close background tabs before active without visiting them.',
        visit:
          'Visit active first tab, then Ctrl+Tab ascending; verify selected tab and named editor.',
        edit: 'Each tab ascending via Ctrl+Tab: click heading end, type zStageTwoz, save, verify; undo, save, verify marker absent.',
        tools:
          'Active tab only: 3 unchanged Source/Edit switches, 3 Quick Open query/cancel operations, 3 HTML image-reference paste/save/undo/save operations. Verify inserted image and its undo. Native clipboard helper restores prior clipboard.',
      },
      closedObservationSeconds: [30, 60, 120],
    },
    null,
    2,
  ),
)
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const waitingSince = Date.now()
while (
  execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' }).includes('/private/tmp/Milo-stage2-')
) {
  if (Date.now() - waitingSince > 180000) throw new Error('Previous isolated run has not exited')
  await delay(1000)
}
for (const run of runs) {
  try {
    await access(`${root}/stop-after-current`)
    await writeFile(
      `${root}/queue.json`,
      JSON.stringify({ state: 'stopped at checkpoint', next: run, at: new Date().toISOString() }),
    )
    process.exit(0)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  try {
    await access(`${root}/runs/${run}/complete.json`)
    const actions = JSON.parse(await readFile(`${root}/runs/${run}/actions.json`, 'utf8'))
    if (!actions.uiVerified || actions.notFullyValidated)
      throw new Error(`Existing trial needs review before resuming: ${run}`)
    try {
      await access(`${root}/runs/${run}/invalid.json`)
      throw new Error(`Existing invalid trial must be archived before retry: ${run}`)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    console.log(`SKIP existing complete ${run}; validity must be reviewed independently`)
    continue
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  execFileSync(process.execPath, ['scripts/prepare-native-memory-run.mjs', root, run], {
    stdio: 'inherit',
  })
  const app = `/private/tmp/Milo-stage2-${run.split('-')[0]}.app`
  await writeFile(
    `${root}/queue.json`,
    JSON.stringify({ run, state: 'awaiting UI', at: new Date().toISOString() }),
  )
  const child = spawn(
    process.execPath,
    ['scripts/native-memory-runner.mjs', app, `${root}/runs/${run}`],
    {
      env: { ...process.env, MILO_NATIVE_DETECT_CLOSE: '1' },
      stdio: 'inherit',
    },
  )
  const actionGateEpochMs = Date.now() + 15000
  const gate = setTimeout(() => {
    void writeFile(
      `${root}/queue.json`,
      JSON.stringify({
        run,
        state: 'ready for UI',
        actionGateEpochMs,
        at: new Date().toISOString(),
      }),
    )
    console.log(`READY ${run}; use exact app path ${app}`)
  }, 15000)
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', resolve)
  })
  clearTimeout(gate)
  if (code !== 0) throw new Error(`${run} failed with code ${code}; refusing next launch`)
  await writeFile(
    `${root}/queue.json`,
    JSON.stringify({ run, state: 'closed observation complete', at: new Date().toISOString() }),
  )
  await delay(2000)
}
for (const run of runs) {
  const actions = JSON.parse(await readFile(`${root}/runs/${run}/actions.json`, 'utf8'))
  await access(`${root}/runs/${run}/complete.json`)
  if (!actions.uiVerified || actions.notFullyValidated || !actions.closedEpochMs)
    throw new Error(`Matrix acceptance incomplete: ${run}`)
  try {
    await access(`${root}/runs/${run}/invalid.json`)
    throw new Error(`Matrix contains invalid trial: ${run}`)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}
await writeFile(`${root}/matrix-complete.json`, JSON.stringify({ at: new Date().toISOString() }))
