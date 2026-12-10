// Native Windows IPC/window test. No WebView/editor or real user files.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'

assert.equal(process.platform, 'win32', 'This probe requires a real Windows runner')
const output = process.env.MILO_INSTANCE_ARTIFACTS || join(tmpdir(), 'milo-windows-instance')
await mkdir(output, { recursive: true })
const root = await mkdtemp(join(tmpdir(), 'milo-instance-'))
const binary = resolve('src-tauri/target/debug/examples/windows_instance_probe.exe')
const processes = []
const observations = []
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
async function state(directory) {
  try {
    return JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'))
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
  observations.push({ directory, action, ...result })
  return result
}
function launch(directory, cwd, args) {
  const child = spawn(binary, args, {
    cwd,
    shell: false,
    env: {
      ...process.env,
      MILO_INSTANCE_PROBE_DIR: directory,
      MILO_INSTANCE_PROBE_ID: `io.github.milo.instance-probe-${directory.split(/[\\/]/).at(-1)}`,
    },
  })
  const record = { pid: child.pid, cwd, args, stdout: '', stderr: '' }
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
async function acknowledgeAll(directory) {
  const snapshot = await command(directory, 'snapshot')
  for (const request of snapshot.requests)
    await command(directory, 'ack', { requestId: request.id })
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
  const initial = await waitFor(() => {
    if (primary.record.error || primary.record.code !== undefined) {
      throw new Error(
        `Primary probe exited before native readiness: ${JSON.stringify(primary.record)}`,
      )
    }
    return state(directory)
  }, 'primary native readiness')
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
  let current = await command(directory, 'snapshot')
  assert.equal(current.pid, initial.pid)
  assert.equal(current.requests.length, 7)
  assert.equal(current.requests.filter((r) => r.error).length, 4)
  assert(current.requests.some((r) => r.path.endsWith(forwarded) && !r.error))
  assert.equal(current.visible, true)
  const duplicate = launch(directory, cwdB, [forwarded])
  await exited(duplicate)
  assert.equal((await command(directory, 'snapshot')).requests.length, 7)
  for (const action of ['hide', 'minimize']) {
    const before = await command(directory, action)
    assert(action === 'hide' ? !before.visible : before.minimized)
    await exited(launch(directory, cwdB, []))
    current = await command(directory, 'snapshot')
    assert.equal(current.visible, true)
    assert.equal(current.minimized, false)
    assert.equal(current.requests.length, 7, 'activation without files changed the queue')
  }
  const old = current.requests.find((r) => r.path.endsWith(forwarded))
  await command(directory, 'ack', { requestId: old.id })
  await command(directory, 'ack', { requestId: old.id })
  assert.equal((await command(directory, 'snapshot')).requests.length, 6)
  await exited(launch(directory, cwdB, [forwarded]))
  current = await command(directory, 'snapshot')
  assert.notEqual(current.requests.find((r) => r.path.endsWith(forwarded)).id, old.id)
  await acknowledgeAll(directory)
  await command(directory, 'begin-close')
  await exited(launch(directory, cwdB, [forwarded]))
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
  current = await command(cold, 'snapshot')
  assert.equal(current.requests.length, 2, 'simultaneous startup lost a file')
  assert(current.requests.some((r) => r.path.endsWith(first)))
  assert(current.requests.some((r) => r.path.endsWith(forwarded)))
  await acknowledgeAll(cold)
  await command(cold, 'shutdown')
  await exited(survivor)
  await writeFile(
    join(output, 'results.json'),
    JSON.stringify(
      {
        status: 'passed',
        native: true,
        root,
        observations,
        processes: processes.map((p) => p.record),
        limits:
          'Real Win32/Tauri/plugin/OpenQueue and native window flags; no editor/WebView, unsaved GUI interaction, foreground-focus acceptance, Explorer association, UNC server permissions or elevation crossing.',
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
      { error: String(error), root, observations, processes: processes.map((p) => p.record) },
      null,
      2,
    ) + '\n',
  )
  throw error
} finally {
  for (const process of processes) if (process.child.exitCode === null) process.child.kill()
}
