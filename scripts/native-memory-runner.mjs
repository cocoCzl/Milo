// Ordinary macOS Release process sampling. UI actions are performed separately
// through native computer use; this runner never injects code into the WebView.
// Each invocation owns a new, isolated run and fails closed on process ambiguity.
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { homedir } from 'node:os'
const [appPath, outputPath] = process.argv.slice(2)
if (!appPath || !outputPath) throw new Error('Usage: TEMP_APP.app RUN_OUTPUT')
const app = resolve(appPath)
const output = resolve(outputPath)
if (!app.startsWith('/private/tmp/Milo-stage2-') || !app.endsWith('.app'))
  throw new Error('Expected isolated stage2 app')
await mkdir(output, { recursive: true })
const processes = () =>
  new Map(
    execFileSync('ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((line) => {
        const [, pid, path] = line.match(/^\s*(\d+)\s+(.+)$/)
        return [Number(pid), path]
      }),
  )
const before = processes()
const started = performance.now()
const executable = `${app}/Contents/MacOS/milo`
const child = spawn(executable, [], { stdio: ['ignore', 'ignore', 'pipe'] })
let failure
child.stderr.on('data', (chunk) => {
  void writeFile(`${output}/stderr.txt`, chunk, { flag: 'a' })
})
child.on('error', (error) => {
  failure = String(error)
})
child.on('exit', (code, signal) => {
  failure = `app exit ${code} ${signal}`
})
let members,
  starts,
  closedAt,
  sequence = 0
let previousSampleAt
let sawOpenSession = false
const detectClose = process.env.MILO_NATIVE_DETECT_CLOSE === '1'
const samples = []
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const exists = async (path) => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}
await writeFile(
  `${output}/runner.json`,
  JSON.stringify(
    {
      pid: process.pid,
      mainPid: child.pid,
      app,
      startedAt: new Date().toISOString(),
      nominalIntervalMs: 1000,
      intervalIncludesOverhead: true,
      maximumIsSampled: true,
      singleTestAppGuard: true,
      closeDetection: detectClose
        ? 'isolated settings changed from nonempty to empty; UI must independently verify home'
        : 'external UI phase marker',
    },
    null,
    2,
  ),
)
try {
  for (;;) {
    const iteration = performance.now()
    if (failure) throw new Error(failure)
    const current = processes()
    const otherTestApps = [...current].filter(
      ([pid, path]) =>
        pid !== child.pid &&
        path.startsWith('/private/tmp/Milo-stage2-') &&
        path.endsWith('/Contents/MacOS/milo'),
    )
    if (otherTestApps.length) {
      await writeFile(
        `${output}/invalid.json`,
        JSON.stringify(
          {
            reason: 'A second stage2 test app appeared; UI attribution is ambiguous',
            otherTestApps,
            at: new Date().toISOString(),
          },
          null,
          2,
        ),
      )
      throw new Error('Second isolated test app detected')
    }
    if (current.get(child.pid) !== executable) throw new Error('Main process identity mismatch')
    if (!members) {
      const web = [...current].filter(
        ([pid, path]) =>
          !before.has(pid) &&
          path.includes('/WebKit.framework/') &&
          /\.WebKit\.(WebContent|GPU|Networking)$/.test(path),
      )
      if (web.length > 3) throw new Error('Ambiguous new WebKit processes')
      if (web.length === 3 && new Set(web.map(([, path]) => path.split('.').at(-1))).size === 3) {
        members = [[child.pid, executable], ...web]
        starts = execFileSync(
          'ps',
          ['-p', members.map(([pid]) => pid).join(','), '-o', 'pid=,lstart='],
          { encoding: 'utf8' },
        )
        await writeFile(`${output}/members.json`, JSON.stringify({ members, starts }, null, 2))
      }
    }
    if (members) {
      for (const [pid, path] of members)
        if (current.get(pid) !== path) throw new Error('Member identity changed')
      if (
        execFileSync('ps', ['-p', members.map(([pid]) => pid).join(','), '-o', 'pid=,lstart='], {
          encoding: 'utf8',
        }) !== starts
      )
        throw new Error('PID reused')
      let phase = { name: 'starting' }
      try {
        phase = JSON.parse(await readFile(`${output}/phase.json`, 'utf8'))
      } catch {
        /* no phase yet */
      }
      if (detectClose && phase.name !== 'closed') {
        const settings = JSON.parse(
          await readFile(
            `${homedir()}/Library/Application Support/io.github.milo.audit.stage2/settings.json`,
            'utf8',
          ),
        )
        const paths = settings.startupSession?.openDocumentPaths
        if (paths?.length) sawOpenSession = true
        else if (sawOpenSession && Array.isArray(paths)) {
          phase = { name: 'closed', detectedClosedEpochMs: Date.now() }
          await writeFile(`${output}/phase.json`, JSON.stringify(phase))
        }
      }
      if (phase.name === 'closed' && closedAt === undefined) closedAt = performance.now()
      const rawFile = `${output}/footprint-${String(sequence++).padStart(4, '0')}.json`
      const footprintStart = performance.now()
      execFileSync(
        'footprint',
        ['-f', 'bytes', '-j', rawFile, ...members.flatMap(([pid]) => ['-p', String(pid)])],
        { stdio: ['ignore', 'ignore', 'pipe'] },
      )
      const sample = JSON.parse(await readFile(rawFile, 'utf8'))
      const atMs = performance.now() - started
      samples.push({
        atMs,
        epochMs: Date.now(),
        phase,
        closedMs: closedAt === undefined ? null : performance.now() - closedAt,
        overheadMs: performance.now() - iteration,
        footprintMs: performance.now() - footprintStart,
        intervalMs: previousSampleAt === undefined ? null : atMs - previousSampleAt,
        totalFootprint: sample['total footprint'],
        processes: sample.processes.map(({ name, pid, footprint }) => ({ name, pid, footprint })),
      })
      previousSampleAt = atMs
      await writeFile(`${output}/samples.json`, JSON.stringify({ samples }, null, 2))
      if (closedAt !== undefined && performance.now() - closedAt >= 121000) break
      if (await exists(`${output}/stop`)) break
    }
    if (performance.now() - started > 15 * 60_000) throw new Error('Run timed out')
    await delay(Math.max(0, 1000 - (performance.now() - iteration)))
  }
  await writeFile(
    `${output}/complete.json`,
    JSON.stringify(
      {
        samples: samples.length,
        observedMax: Math.max(...samples.map((s) => s.totalFootprint)),
        finishedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  )
} catch (error) {
  await writeFile(`${output}/failure.json`, JSON.stringify({ error: String(error) }))
  throw error
} finally {
  // UI close/save acceptance precedes this. Termination only cleans an empty
  // sampling process, never approves save or discards a user's document.
  if (processes().get(child.pid) === executable) child.kill('SIGTERM')
}
