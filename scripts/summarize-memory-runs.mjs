import { readFile, writeFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
const root = resolve(process.argv[2] ?? '')
if (!process.argv[2]) throw new Error('Usage: REVIEW_DIRECTORY')
const MiB = 1024 * 1024
const percentile = (values, p) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * p)]
const read = async (path) => {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}
const rows = []
for (const run of (await readdir(`${root}/runs`)).sort()) {
  const base = `${root}/runs/${run}`
  const invalid = await read(`${base}/invalid.json`)
  const failure = await read(`${base}/failure.json`)
  const complete = await read(`${base}/complete.json`)
  const actions = await read(`${base}/actions.json`)
  const data = await read(`${base}/samples.json`)
  if (!data) continue
  const samples = data.samples
  const at = (sample) => ({
    epochMs: sample.epochMs,
    totalMiB: sample.totalFootprint / MiB,
    processesMiB: Object.fromEntries(sample.processes.map((p) => [p.name, p.footprint / MiB])),
  })
  const closedEpochMs =
    actions?.closedEpochMs ?? samples.find((s) => s.phase.closedEpochMs)?.phase.closedEpochMs
  const checkpoints = Object.fromEntries(
    [30, 60, 120].map((seconds) => {
      if (!closedEpochMs) return [seconds, null]
      const target = closedEpochMs + seconds * 1000
      const sample = samples.reduce((a, b) =>
        Math.abs(a.epochMs - target) < Math.abs(b.epochMs - target) ? a : b,
      )
      const gapMs = sample.epochMs - target
      const covered = samples[0].epochMs <= target && samples.at(-1).epochMs >= target
      return [seconds, covered && Math.abs(gapMs) <= 1500 ? { ...at(sample), gapMs } : null]
    }),
  )
  const tail = closedEpochMs
    ? samples.filter(
        (s) => s.epochMs >= closedEpochMs + 110000 && s.epochMs <= closedEpochMs + 120000,
      )
    : []
  const names = [...new Set(samples.flatMap((s) => s.processes.map((p) => p.name)))]
  const summarize = (entries) => {
    if (!entries.length) return null
    return {
      samples: entries.length,
      firstEpochMs: entries[0].epochMs,
      lastEpochMs: entries.at(-1).epochMs,
      meanMiB: entries.reduce((n, s) => n + s.totalFootprint / MiB, 0) / entries.length,
      sampledMaxMiB: Math.max(...entries.map((s) => s.totalFootprint / MiB)),
      processesMiB: Object.fromEntries(
        names.map((name) => {
          const values = entries.map(
            (s) => (s.processes.find((p) => p.name === name)?.footprint ?? 0) / MiB,
          )
          return [
            name,
            {
              mean: values.reduce((a, b) => a + b, 0) / values.length,
              sampledMax: Math.max(...values),
            },
          ]
        }),
      ),
    }
  }
  const between = (from, to) => samples.filter((s) => s.epochMs >= from && s.epochMs < to)
  const actionEnd = actions?.actionsEndEpochMs ?? actions?.endEpochMs
  rows.push({
    run,
    status: invalid
      ? 'invalid'
      : failure
        ? 'failed'
        : !complete
          ? 'incomplete'
          : !actions?.closedEpochMs
            ? 'unverified'
            : actions?.notFullyValidated
              ? 'partial'
              : 'complete',
    invalid,
    failure,
    actions,
    samples: samples.length,
    sampledMax: at(samples.reduce((a, b) => (a.totalFootprint > b.totalFootprint ? a : b))),
    processSampledMaxMiB: Object.fromEntries(
      names.map((name) => [
        name,
        Math.max(...samples.map((s) => s.processes.find((p) => p.name === name)?.footprint ?? 0)) /
          MiB,
      ]),
    ),
    checkpoints,
    preActionLast10s: actions?.startEpochMs
      ? summarize(between(actions.startEpochMs - 10000, actions.startEpochMs))
      : null,
    actionPhase:
      actions?.startEpochMs && actionEnd
        ? summarize(between(actions.startEpochMs, actionEnd))
        : null,
    postActionBeforeClose:
      actionEnd && actions?.closeStartEpochMs
        ? summarize(between(actionEnd, actions.closeStartEpochMs))
        : null,
    postActionLast10sBeforeClose:
      actionEnd && actions?.closeStartEpochMs
        ? summarize(
            between(
              Math.max(actionEnd, actions.closeStartEpochMs - 10000),
              actions.closeStartEpochMs,
            ),
          )
        : null,
    closedTailByProcess110To120s: summarize(tail),
    tail110To120s: {
      samples: tail.length,
      meanMiB: tail.length
        ? tail.reduce((n, s) => n + s.totalFootprint / MiB, 0) / tail.length
        : null,
    },
    intervalsMs: {
      median: percentile(
        samples.slice(1).map((s) => s.intervalMs),
        0.5,
      ),
      p95: percentile(
        samples.slice(1).map((s) => s.intervalMs),
        0.95,
      ),
    },
    samplerOverheadMs: {
      median: percentile(
        samples.map((s) => s.overheadMs),
        0.5,
      ),
      p95: percentile(
        samples.map((s) => s.overheadMs),
        0.95,
      ),
    },
  })
}
await writeFile(
  `${root}/summary.json`,
  JSON.stringify(
    {
      note: 'Physical footprint; independent fresh app processes. Maxima are sampled, not continuous peaks. Per-process maxima may occur at different times. Checkpoint times use UI-confirmed close timestamp; tail is the mean from 110 through 120s. No forced GC. Raw samples retain actual intervals and sampler overhead.',
      rows,
    },
    null,
    2,
  ),
)
console.log(
  rows.map((r) => ({
    run: r.run,
    status: r.status,
    maxMiB: r.sampledMax.totalMiB,
    at30: r.checkpoints[30]?.totalMiB,
    at60: r.checkpoints[60]?.totalMiB,
    at120: r.checkpoints[120]?.totalMiB,
  })),
)
