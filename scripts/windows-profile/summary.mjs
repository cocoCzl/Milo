// All CPU rates are shares of the VM (100 = every logical CPU busy).
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
const dir = process.argv[2]
const read = async (name) => (await readFile(join(dir, name), 'utf8')).replace(/^\uFEFF/, '')
const lines = async (name) =>
  (await read(name))
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line))
const report = JSON.parse(await read('report.json'))
assert(report.complete && report.collectorOk && report.features === '[]')
const manifest = createHash('sha256')
  .update(await read('fixtures.json'))
  .digest('hex')
assert.equal(manifest, '56daf8fd96f3b56727ab6cc74d7f69c36298ec68cda83005710a8737e73e9219')
const events = await lines('events.jsonl')
const samples = await lines('samples.jsonl')
const roles = await lines('roles.jsonl')
const processors = report.environment.logical
const sum = (values) => values.reduce((a, b) => a + b, 0)
const mean = (values) => sum(values) / values.length
const max = (values) => Math.max(...values)
const round = (n) => Math.round(n * 10000) / 10000
const mib = (bytes) => bytes / 1048576
const app = (row) => !['sampler', 'driver'].includes(row[1])
const idle = events.filter((e) => e.kind === 'idle')
const required =
  'home blank tabs1 tabs5 tabs10 tabs20 hidden20 restored20 closed loop1 loop2 loop3 loop4 loop5 restart note-01 large long untyped javascript tables tables-read pictures pictures-read mixed mixed-read source edit-again'.split(
    ' ',
  )
assert.deepEqual(
  idle.map((e) => e.name),
  required,
)
const summary = {
  sha: report.sha,
  trial: report.trial,
  manifest,
  run: report.run,
  metrics: {},
  residual: [],
  roles: [...new Set(roles.map((r) => r.role))],
  actions: [],
  warnings: [],
}
const deltas = []
for (let i = 1; i < samples.length; i++) {
  const a = samples[i - 1],
    b = samples[i]
  const dt = b.ms - a.ms
  assert(dt > 0)
  const prev = new Map(a.rows.map((r) => [r[0], r]))
  const rows = b.rows.map((r) => {
    const before = prev.get(r[0])
    const ms = before ? (r[5] - before[5]) / 10000 : null
    assert(r.length === 8 && r[2] > 0 && r[3] >= 0 && r[4] > 0 && r[6] >= 0 && r[7] >= 0)
    return [...r, ms]
  })
  // Process(_Total) sums live processes. Its raw value can decrease on exit.
  // Idle is cumulative across processors. Use the same elapsed time base as
  // process CPU and aggregate over whole intervals before computing the ratio.
  const idleMs = (b.idle - a.idle) / 10000
  assert(Number.isFinite(idleMs) && idleMs >= 0, 'Invalid system idle counter')
  deltas.push({ start: a.ms, end: b.ms, dt, idleMs, rows, readMs: b.readMs, foreign: b.foreignWV })
}
function totals(rows) {
  return {
    privateMiB: mib(sum(rows.map((r) => r[2]))),
    residentMiB: mib(sum(rows.map((r) => r[3]))),
    wsSumMiB: mib(sum(rows.map((r) => r[4]))),
    processes: rows.length,
    threads: sum(rows.map((r) => r[6])),
    handles: sum(rows.map((r) => r[7])),
  }
}
function stats(list, keep) {
  const values = list.map((d) => totals(d.rows.filter(keep)))
  const time = sum(list.map((d) => d.dt))
  const cpu = list.map((d) => sum(d.rows.filter(keep).map((r) => r[8] ?? 0)))
  const result = {
    cpuPct: round((100 * sum(cpu)) / time / processors),
    cpuMaxPct: round(max(cpu.map((v, i) => (100 * v) / list[i].dt / processors))),
  }
  for (const k in values[0]) result[k] = round(mean(values.map((t) => t[k])))
  return result
}
for (const e of idle) {
  const duration = e.name === 'closed' ? 120 : 45
  assert(e.end - e.start >= duration * 1000 - 5)
  const all = deltas.filter((d) => d.end >= e.start && d.end <= e.end)
  const tail = all.filter((d) => d.start >= e.end - 20000)
  assert(tail.length >= 17 && sum(tail.map((r) => r.dt)) >= 17500, 'Sparse window: ' + e.name)
  for (const d of tail) {
    const owned = d.rows.filter(app)
    assert(
      owned.filter((r) => r[1] === 'main').length === 1 &&
        owned.find((r) => r[1] === 'main')[0].split('/')[0] === String(e.main),
      'main identity: ' + e.name,
    )
    assert(
      owned.some((r) => r[1] === 'browser') &&
        owned.some((r) => r[1] === 'renderer') &&
        owned.some((r) => r[3] > 0),
      'Missing WebView counters: ' + e.name,
    )
    assert(d.rows.some((r) => r[1] === 'sampler') && d.rows.some((r) => r[1] === 'driver'))
  }
  const kinds = [...new Set(tail.flatMap((d) => d.rows.map((r) => r[1])))]
  const byRole = Object.fromEntries(kinds.map((role) => [role, stats(tail, (r) => r[1] === role)]))
  const shifts = tail.filter((d) => d.rows.some((r) => app(r) && r[8] === null)).length
  if (shifts > 0 || kinds.includes('unknown'))
    summary.warnings.push([e.name, 'role or new PID', shifts, kinds])
  const peak = all.map((d) => totals(d.rows.filter(app)))
  const checkpoints = {}
  if (e.name === 'closed')
    for (const sec of [30, 60, 120]) {
      const closest = all.filter((d) => d.end <= e.start + sec * 1000).at(-1)
      assert(closest && e.start + sec * 1000 - closest.end < 2000)
      checkpoints[sec] = {
        elapsed: round((closest.end - e.start) / 1000),
        ...totals(closest.rows.filter(app)),
      }
    }
  const wall = sum(tail.map((d) => d.dt))
  const busy = 100 * (1 - sum(tail.map((d) => d.idleMs)) / wall / processors)
  const validLoad = busy >= 0 && busy <= 100
  if (!validLoad) summary.warnings.push([e.name, 'Invalid VM idle delta', busy])
  summary.metrics[e.name] = {
    ...stats(tail, app),
    byRole,
    checkpoints,
    web: stats(tail, (r) => app(r) && r[1] !== 'main'),
    vmBusyPct: validLoad ? round(busy) : null,
    samples: tail.length,
    seconds: round(wall / 1000),
    maxForeignWV: max(tail.map((d) => d.foreign)),
    peak: Object.fromEntries(
      Object.keys(peak[0]).map((k) => [k, round(max(peak.map((t) => t[k])))]),
    ),
  }
}
for (const e of events) {
  if (e.kind === 'idle') continue
  if (e.kind === 'residual') {
    const last = deltas.filter((d) => d.end <= e.end).at(-1)
    assert(last && e.end - last.end < 2000)
    summary.residual.push({
      name: e.name,
      afterQuitMs: round(last.end - events.find((x) => x.kind === 'quit' && x.name === e.name).end),
      remaining: last.rows.filter(app).map((r) => r.slice(0, 2)),
    })
  } else if (e.kind === 'launch') {
    summary.actions.push({
      kind: e.kind,
      name: e.name,
      visible: round(e.details.visible - e.start),
      ready: round(e.details.ready - e.details.visible),
      ms: round(e.details.ready - e.start),
    })
  } else summary.actions.push({ kind: e.kind, name: e.name, ms: round(e.end - e.start) })
}
assert.equal(summary.residual.length, 9)
assert.equal(summary.actions.filter((r) => r.kind === 'open').length, 54)
summary.collector = {
  samples: samples.length,
  maxGapMs: round(max(deltas.map((d) => d.dt))),
  meanReadMs: round(mean(samples.map((d) => d.readMs))),
  maxReadMs: max(samples.map((d) => d.readMs)),
  sampler: stats(deltas, (r) => r[1] === 'sampler'),
  controller: stats(deltas, (r) => r[1] === 'driver'),
}
await writeFile(join(dir, 'summary.json'), JSON.stringify(summary) + '\n', { flag: 'wx' })
console.log(
  'Validated',
  summary.trial,
  summary.run,
  summary.manifest,
  summary.roles,
  summary.collector,
  summary.warnings,
)
console.table(
  Object.entries(summary.metrics).map(([phase, v]) => ({
    phase,
    privateMiB: v.privateMiB,
    residentMiB: v.residentMiB,
    cpuPct: v.cpuPct,
    handles: v.handles,
    vmBusyPct: v.vmBusyPct,
  })),
)
