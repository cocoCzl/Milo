// Native Windows IPC/window test. No WebView/editor or real user files.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join, basename, toNamespacedPath } from 'node:path'

assert.equal(process.platform, 'win32', 'This probe requires a real Windows runner')
const output = process.env.MILO_INSTANCE_ARTIFACTS || join(tmpdir(), 'milo-windows-instance')
await mkdir(output, { recursive: true })
const root = await mkdtemp(join(tmpdir(), 'milo-instance-'))
const binary = resolve('src-tauri/target/debug/examples/windows_instance_probe.exe')
const processes = []
const observations = []
const slowPaths = []
const now = () => Math.round(performance.now())
const commands = new Map()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
async function waitFor(check, label, timeout = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const value = await check()
    if (value) return value
    await sleep(30)
  }
  throw new Error(`Timed out: ${label}`)
}
async function state(directory, file = 'state.json') {
  try {
    return JSON.parse(await readFile(join(directory, file), 'utf8'))
  } catch {
    return null
  }
}
async function command(directory, action, extra = {}) {
  const id = (commands.get(directory) || 0) + 1
  commands.set(directory, id)
  await writeFile(join(directory, 'command.json'), JSON.stringify({ id, action, ...extra }))
  const result = await waitFor(async () => {
    const snapshot = await state(directory)
    return snapshot?.command === id && snapshot
  }, action)
  observations.push({ ms: now(), directory, action, ...result })
  return result
}
function launch(directory, cwd, args, hold) {
  const started = now()
  const child = spawn(binary, args, {
    cwd,
    shell: false,
    env: {
      ...process.env,
      ...(hold ? { MILO_INSTANCE_PROBE_HOLD: hold } : {}),
      MILO_INSTANCE_PROBE_DIR: directory,
      MILO_INSTANCE_PROBE_ID: `io.github.milo.instance-probe-${directory.split(/[\\/]/).at(-1)}`,
    },
  })
  const record = { started, pid: child.pid, cwd, args, stdout: '', stderr: '' }
  child.stdout.on('data', (data) => {
    record.stdout += data
  })
  child.stderr.on('data', (data) => {
    record.stderr += data
  })
  const done = new Promise((resolve) => {
    child.on('error', (error) => {
      record.error = String(error)
      resolve(record)
    })
    child.on('exit', (code, signal) => {
      record.exited = now()
      record.code = code
      record.signal = signal
      resolve(record)
    })
  })
  processes.push({ child, done, record })
  return processes.at(-1)
}
async function exited(process) {
  await waitFor(
    () => process.record.code !== undefined || process.record.error,
    'secondary process exit',
  )
  assert.equal(process.record.code, 0, JSON.stringify(process.record))
}
// A sender exiting means the receiver accepted the arguments. Wait for
// validation separately before asserting the canonical paths and IDs.
async function validated(directory) {
  return waitFor(async () => {
    const snapshot = await command(directory, 'snapshot')
    return snapshot.validating === 0 && snapshot
  }, 'all registered launch arguments published')
}
async function acknowledgeAll(directory) {
  const snapshot = await command(directory, 'snapshot')
  assert.equal(snapshot.validating, 0)
  for (const [index, request] of snapshot.requests.entries()) {
    const after = await command(directory, 'ack', { requestId: request.id })
    assert.deepEqual(after.requests, snapshot.requests.slice(index + 1))
  }
}

// A synthetic pause immediately before a real local filesystem operation.
// Never probe a live network share or require an unreachable server.
async function measureSlowPath({
  stage,
  cold = false,
  batch = false,
  confirming = false,
  missing = false,
  timeoutCase,
  view,
}) {
  const dir = await mkdtemp(join(root, 'slow-'))
  const cwd = join(dir, '发起 目录')
  await mkdir(cwd)
  const slow = 'slow B.md'
  const files = batch ? ['A.md', slow, 'C.md'] : [slow]
  for (const name of [...files, 'D.md']) await writeFile(join(cwd, name), '# synthetic')
  const result = { dir, stage, cold, batch, confirming, missing, view, timeoutCase }
  slowPaths.push(result)
  const primary = launch(dir, cold ? cwd : root, cold ? files : [], stage)
  const senders = []
  if (!cold) {
    await waitFor(() => state(dir), 'warm receiver ready')
    const before = await command(dir, view)
    assert(view === 'hide' ? !before.visible : before.minimized)
    if (confirming) await command(dir, 'begin-close')
    senders.push(launch(dir, cwd, files))
  }
  try {
    result.entered = await waitFor(() => state(dir, 'entered.json'), 'controlled ' + stage)
    result.enteredMs = now()
    assert.equal(result.entered.pid, primary.child.pid)
    if (missing) await unlink(join(cwd, slow))
    // Release is controlled by this process, independent of Tauri. On the
    // synchronous implementation these launches are stuck behind LaunchGate.
    senders.push(launch(dir, cwd, ['D.md']))
    senders.push(launch(dir, cwd, []))
    const probeDeadline = now() + 3000
    while (now() < probeDeadline) {
      if (
        (await state(dir, 'pulse.json')) &&
        senders.every((p) => p.record.code === 0) &&
        (await state(dir))
      )
        break
      await sleep(20)
    }
    result.exitedWhileHeld = senders.map((p) => p.record.code === 0)
    result.readyWhileHeld = !!(await state(dir))
    result.pulseWhileHeld = await state(dir, 'pulse.json')
    assert.equal(result.entered.onMain, false)
    assert.equal(result.entered.closeLockAvailable, true)
    assert(result.readyWhileHeld && result.pulseWhileHeld && !result.pulseWhileHeld.released)
    assert.equal(result.pulseWhileHeld.onMain, true)
    assert(result.exitedWhileHeld.every(Boolean), 'a sender waited for slow I/O')
    result.during = await command(dir, 'snapshot')
    assert(result.during.visible && !result.during.minimized)
    assert(result.during.validating > 0 && result.during.closeBlocked)
    assert.deepEqual(
      result.during.requests.map((r) => basename(r.path)),
      batch ? ['A.md'] : [],
    )
    result.laneMs = await waitFor(async () => {
      const ms = await state(dir, 'lane.json')
      return ms === null ? false : { elapsed: ms }
    }, 'document I/O lane while launch validation is held')
    if (!confirming) await command(dir, 'begin-close')
    result.close = await command(dir, 'complete-close')
    assert.match(result.close.closeResult, /launch request arrived while closing/)
    await command(dir, 'cancel-close')
    await command(dir, 'request-exit')
    result.prevented = await waitFor(() => state(dir, 'prevented.json'), 'real ExitRequested veto')
    // Restore once more using only an empty activation, with B still held.
    if (view) {
      const hidden = await command(dir, view)
      assert(view === 'hide' ? !hidden.visible : hidden.minimized)
      const activation = launch(dir, cwd, [])
      senders.push(activation)
      await exited(activation)
      result.restored = await command(dir, 'snapshot')
      assert(
        result.restored.visible && !result.restored.minimized && result.restored.validating > 0,
      )
      assert.deepEqual(result.restored.requests, result.during.requests)
    }
    if (timeoutCase) {
      // Let the real production budget elapse. The lookup is still paused.
      result.timeout = await validated(dir)
      assert.equal(result.timeout.activeLookups, 1)
      assert.equal(result.timeout.requests.length, 2)
      assert.match(result.timeout.requests[0].error, /timed out/)
      assert.equal(result.timeout.requests[0].path, slow)
      assert.equal(basename(result.timeout.requests[1].path), 'D.md')
      assert(!result.timeout.requests[1].error)
      await acknowledgeAll(dir)
      const cleared = await command(dir, 'begin-close')
      assert.equal(cleared.closeBlocked, false)
      await command(dir, 'cancel-close')
      if (timeoutCase === 'quit') {
        await command(dir, 'shutdown')
        await exited(primary)
        result.exitedBeforeRelease = primary.record.exited
        return
      }
    }
  } finally {
    result.releaseMs = now()
    await writeFile(join(dir, 'release'), 'resume real I/O')
  }
  await Promise.all(senders.map(exited))
  result.pulse = await waitFor(() => state(dir, 'pulse.json'), 'event-loop task')
  assert.equal(result.pulse.onMain, true)
  await waitFor(() => state(dir), 'ready after release')
  if (timeoutCase) {
    result.lateCompletion = await waitFor(async () => {
      const current = await command(dir, 'snapshot')
      return current.activeLookups === 0 && current
    }, 'late worker returned')
    assert.deepEqual(result.lateCompletion.requests, [])
    assert.equal(result.lateCompletion.closeBlocked, false)
    await command(dir, 'shutdown')
    await exited(primary)
    return
  }
  const expected = [...files, 'D.md']
  result.final = await validated(dir)
  assert.deepEqual(
    result.final.requests.map((r) => basename(r.path)),
    expected,
  )
  assert.equal(result.final.requests.filter((r) => r.error).length, missing ? 1 : 0)
  for (const r of result.final.requests) {
    if (r.error) assert.match(r.error, /Could not resolve launch path/)
    // TEMP can contain a DOS 8.3 alias (RUNNER~1). Compare the full resolved
    // target, including the sender's directory and the extended path prefix.
    else assert.equal(r.path, toNamespacedPath(await realpath(join(cwd, basename(r.path)))))
  }
  assert.equal(result.final.activationGeneration, senders.length)
  assert(result.final.visible && !result.final.minimized)
  await acknowledgeAll(dir)
  result.consumed = await command(dir, 'snapshot')
  assert.deepEqual(result.consumed.requests, [])
  await command(dir, 'shutdown')
  await exited(primary)
  console.log('Slow path observation', JSON.stringify(result))
}

try {
  const cwdA = join(root, '启动 目录'),
    cwdB = join(root, '发起 目录')
  await mkdir(cwdA)
  await mkdir(cwdB)
  const first = '初始 一.md',
    second = '初始二.markdown',
    forwarded = '转发 空格 #%25.MD'
  await writeFile(join(cwdA, first), '# first synthetic')
  await writeFile(join(cwdA, second), '# second synthetic')
  await writeFile(join(cwdB, forwarded), '# forwarded synthetic')
  await writeFile(join(cwdB, 'unsupported.txt'), 'synthetic')
  await mkdir(join(cwdB, 'directory.md'))
  const directory = await mkdtemp(join(root, 'ordered-'))
  const primary = launch(directory, cwdA, [first, second])
  const ready = await waitFor(() => {
    if (primary.record.error || primary.record.code !== undefined) {
      throw new Error(
        `Primary probe exited before native readiness: ${JSON.stringify(primary.record)}`,
      )
    }
    return state(directory)
  }, 'primary native readiness')
  assert.equal(ready.pid, primary.child.pid)
  const initial = await validated(directory)
  assert.equal(initial.pid, primary.child.pid)
  assert.equal(initial.requests.length, 2, 'initial multiple-file arguments were lost')
  assert.equal(initial.visible, false)
  const child = launch(directory, cwdB, [
    forwarded,
    join(cwdA, first),
    'missing.md',
    'directory.md',
    'unsupported.txt',
    '--unsupported',
  ])
  await exited(child)
  let current = await validated(directory)
  assert.equal(current.pid, initial.pid)
  assert.equal(current.requests.length, 7)
  assert.equal(current.requests.filter((r) => r.error).length, 4)
  assert(current.requests.some((r) => r.path.endsWith(forwarded) && !r.error))
  assert.equal(current.visible, true)
  const duplicate = launch(directory, cwdB, [forwarded])
  await exited(duplicate)
  assert.equal((await validated(directory)).requests.length, 7)
  for (const action of ['hide', 'minimize']) {
    const before = await command(directory, action)
    assert(action === 'hide' ? !before.visible : before.minimized)
    await exited(launch(directory, cwdB, []))
    current = await validated(directory)
    assert.equal(current.visible, true)
    assert.equal(current.minimized, false)
    assert.equal(current.requests.length, 7, 'activation without files changed the queue')
  }
  const old = current.requests.find((r) => r.path.endsWith(forwarded))
  await command(directory, 'ack', { requestId: old.id })
  await command(directory, 'ack', { requestId: old.id })
  assert.equal((await validated(directory)).requests.length, 6)
  await exited(launch(directory, cwdB, [forwarded]))
  current = await validated(directory)
  assert.notEqual(current.requests.find((r) => r.path.endsWith(forwarded)).id, old.id)
  await acknowledgeAll(directory)
  await command(directory, 'begin-close')
  await exited(launch(directory, cwdB, [forwarded]))
  await validated(directory)
  current = await command(directory, 'complete-close')
  assert.equal(current.requests.length, 1)
  assert.match(current.closeResult, /launch request arrived while closing/)
  assert.equal(primary.child.exitCode, null, 'close completion lost a forwarded request')
  await command(directory, 'cancel-close')
  await acknowledgeAll(directory)
  await command(directory, 'begin-close')
  await exited(launch(directory, cwdB, []))
  current = await command(directory, 'complete-close')
  assert.equal(current.requests.length, 0)
  assert.match(current.closeResult, /launch request arrived while closing/)
  assert.equal(
    primary.child.exitCode,
    null,
    'activation without files must invalidate old close approval',
  )
  await command(directory, 'cancel-close')
  await command(directory, 'shutdown')
  await exited(primary)

  // Start two real processes without waiting for the first plugin/window.
  const cold = await mkdtemp(join(root, 'cold-'))
  const a = launch(cold, cwdA, [first]),
    b = launch(cold, cwdB, [forwarded])
  const owner = await waitFor(() => state(cold), 'concurrent cold-start owner')
  assert([a.child.pid, b.child.pid].includes(owner.pid))
  const survivor = owner.pid === a.child.pid ? a : b
  await exited(survivor === a ? b : a)
  current = await validated(cold)
  assert.equal(current.requests.length, 2, 'simultaneous startup lost a file')
  assert(current.requests.some((r) => r.path.endsWith(first)))
  assert(current.requests.some((r) => r.path.endsWith(forwarded)))
  await acknowledgeAll(cold)
  await command(cold, 'shutdown')
  await exited(survivor)
  for (const scenario of [
    { stage: 'metadata', view: 'hide', batch: true },
    { stage: 'canonicalize', view: 'minimize', confirming: true, missing: true },
    { stage: 'metadata', cold: true },
    { stage: 'canonicalize', cold: true },
    { stage: 'metadata', view: 'hide', timeoutCase: 'release' },
    { stage: 'canonicalize', view: 'minimize', timeoutCase: 'quit' },
  ])
    await measureSlowPath(scenario)
  await writeFile(
    join(output, 'results.json'),
    JSON.stringify(
      {
        status: 'passed',
        native: true,
        root,
        observations,
        slowPaths,
        processes: processes.map((p) => p.record),
        limits:
          'Real Win32/Tauri/plugin/OpenQueue and native window flags; no editor/WebView, unsaved GUI interaction, foreground-focus acceptance, Explorer association, UNC server permissions or elevation crossing. Delays before real metadata/canonicalize on local fixtures, not a network share.',
      },
      null,
      2,
    ) + '\n',
  )
  console.log(
    `PASS: real Windows cold/warm two-process forwarding, cwd, retained queue/ack, hidden/minimized activation and close protection. Artifacts: ${output}`,
  )
} catch (error) {
  await writeFile(
    join(output, 'failure.json'),
    JSON.stringify(
      {
        error: String(error),
        root,
        observations,
        slowPaths,
        processes: processes.map((p) => p.record),
      },
      null,
      2,
    ) + '\n',
  )
  throw error
} finally {
  for (const process of processes) if (process.child.exitCode === null) process.child.kill()
}
