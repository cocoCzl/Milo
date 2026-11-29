import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
if (!process.argv[2]) throw new Error('Usage: REVIEW_DIRECTORY (run summarize-memory-runs first)')
const root = resolve(process.argv[2])
const data = JSON.parse(await readFile(`${root}/summary.json`, 'utf8'))
const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const stats = (values) => {
  const valid = values.filter(Number.isFinite)
  return {
    values,
    median: median(valid),
    min: valid.length ? Math.min(...valid) : null,
    max: valid.length ? Math.max(...valid) : null,
  }
}
const groups = []
for (const tabs of [1, 5, 20])
  for (const scenario of ['restore', 'visit', 'edit', 'tools'])
    for (const build of ['baseline', 'optimized']) {
      const rows = data.rows.filter(
        (r) =>
          r.run.startsWith(`${build}-${scenario}-${tabs}-r`) &&
          r.status === 'complete' &&
          r.actions?.harnessVersion === 'shared-object-v1' &&
          r.actions?.uiVerified &&
          (!['edit', 'tools'].includes(scenario) || r.actions?.diskAllOriginalSHA256) &&
          r.checkpoints[120],
      )
      const names = [...new Set(rows.flatMap((r) => Object.keys(r.processSampledMaxMiB)))]
      groups.push({
        build,
        scenario,
        tabs,
        validIndependentRuns: rows.length,
        threeRepeatsComplete: rows.length === 3,
        runNames: rows.map((r) => r.run),
        allSampledMaxMiB: stats(rows.map((r) => r.sampledMax.totalMiB)),
        actionPhaseSampledMaxMiB: stats(rows.map((r) => r.actionPhase?.sampledMaxMiB)),
        preCloseLast10sMeanMiB: stats(rows.map((r) => r.postActionLast10sBeforeClose?.meanMiB)),
        checkpointsMiB: Object.fromEntries(
          [30, 60, 120].map((seconds) => [
            seconds,
            stats(rows.map((r) => r.checkpoints[seconds]?.totalMiB)),
          ]),
        ),
        tail110To120sMeanMiB: stats(rows.map((r) => r.tail110To120s.meanMiB)),
        processes: Object.fromEntries(
          names.map((name) => [
            name,
            {
              sampledMaxMiB: stats(rows.map((r) => r.processSampledMaxMiB[name])),
              tail110To120sMeanMiB: stats(
                rows.map((r) => r.closedTailByProcess110To120s?.processesMiB[name]?.mean),
              ),
              checkpointsMiB: Object.fromEntries(
                [30, 60, 120].map((s) => [
                  s,
                  stats(rows.map((r) => r.checkpoints[s]?.processesMiB[name])),
                ]),
              ),
            },
          ]),
        ),
        sampleIntervalMedianMs: stats(rows.map((r) => r.intervalsMs.median)),
        samplerOverheadMedianMs: stats(rows.map((r) => r.samplerOverheadMs.median)),
      })
    }
const completeGroups = groups.filter((g) => g.threeRepeatsComplete).length
await writeFile(
  `${root}/aggregate.json`,
  JSON.stringify(
    {
      note: 'Ordinary Release, three independent launches per complete cell. No forced GC. Maxima are sampled; values and ranges are retained rather than claiming statistical significance from n=3. Empty/incomplete cells are unvalidated, not zero memory. See per-run actions, actual intervals, overhead, identities and raw footprint JSON.',
      completedCells: completeGroups,
      requiredCells: 24,
      matrixComplete: completeGroups === 24,
      invalidOrIncompleteRuns: data.rows
        .filter((r) => r.status !== 'complete')
        .map((r) => ({ run: r.run, status: r.status })),
      groups,
    },
    null,
    2,
  ),
)
const f = (n) => (Number.isFinite(n) ? n.toFixed(1) : '—')
const lines = [
  '# Native Release memory matrix',
  '',
  `Completed cells: ${completeGroups}/24 (each complete cell requires 3 independent runs). Missing cells remain unvalidated. All figures are MiB; maxima are sampled, not continuous true peaks.`,
  '',
  '| Tabs | Scenario | Build | Valid runs | Sampled maximum, median | Before close, mean median | Closed 30s median | Closed 60s median | Closed 120s median | Closed 110–120s mean median |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...groups.map(
    (g) =>
      `| ${g.tabs} | ${g.scenario} | ${g.build} | ${g.validIndependentRuns}/3 | ${f(g.allSampledMaxMiB.median)} | ${f(g.preCloseLast10sMeanMiB.median)} | ${f(g.checkpointsMiB[30].median)} | ${f(g.checkpointsMiB[60].median)} | ${f(g.checkpointsMiB[120].median)} | ${f(g.tail110To120sMeanMiB.median)} |`,
  ),
  '',
  'Process-specific values, all three repeats, ranges, sampler overhead and actual intervals are in aggregate.json and summary.json. Per-process maxima can occur at different times and must not be summed as one observed peak.',
]
await writeFile(`${root}/MATRIX.md`, lines.join('\n') + '\n')
console.log(`Completed ${completeGroups}/24 cells; each cell needs 3 independent runs.`)
