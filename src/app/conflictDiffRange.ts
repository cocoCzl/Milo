// A bounded changed range, not an automatic merge or a persistent history.
export function changedRange(left: string, right: string) {
  const a = left.split('\n'),
    b = right.split('\n')
  let start = 0,
    tail = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  while (
    tail < a.length - start &&
    tail < b.length - start &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++
  const parts = (lines: string[], text: string) => {
    const prefix =
      lines.slice(0, start).join('\n') + (start > 0 && start < lines.length ? '\n' : '')
    const suffix = tail ? lines.slice(lines.length - tail).join('\n') : ''
    return [prefix, text.slice(prefix.length, text.length - suffix.length), suffix]
  }
  return { left: parts(a, left), right: parts(b, right) }
}

export type DiffPart = {
  leftFrom: number
  leftTo: number
  rightFrom: number
  rightTo: number
  changed: boolean
}
export type LineDiff = {
  left: string[]
  right: string[]
  parts: DiffPart[]
  simplified: boolean
}
// At most one million DP cells (~4 MB), after linear common-edge trimming.
// Above that budget, retain the previous single changed-range presentation.
export const DIFF_CELL_BUDGET = 1_000_000
const linesOf = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []
export function diffLines(left: string, right: string, budget = DIFF_CELL_BUDGET): LineDiff {
  const a = linesOf(left),
    b = linesOf(right)
  let start = 0,
    tail = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  while (
    tail < a.length - start &&
    tail < b.length - start &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++
  const n = a.length - start - tail,
    m = b.length - start - tail
  const parts: DiffPart[] = []
  const add = (
    leftFrom: number,
    leftTo: number,
    rightFrom: number,
    rightTo: number,
    changed: boolean,
  ) => {
    if (leftFrom === leftTo && rightFrom === rightTo) return
    const last = parts.at(-1)
    if (last && last.changed === changed) {
      last.leftTo = leftTo
      last.rightTo = rightTo
    } else parts.push({ leftFrom, leftTo, rightFrom, rightTo, changed })
  }
  add(0, start, 0, start, false)
  const simplified = n > 0 && m > 0 && (n + 1) * (m + 1) > budget
  if (simplified || !n || !m) add(start, start + n, start, start + m, true)
  else {
    // Intern lines once so long near-equal lines do not multiply character
    // comparisons inside the bounded matrix. The original strings stay intact.
    const ids = new Map<string, number>()
    const intern = (line: string) => {
      let id = ids.get(line)
      if (id === undefined) {
        id = ids.size
        ids.set(line, id)
      }
      return id
    }
    const ai = a.slice(start, start + n).map(intern)
    const bi = b.slice(start, start + m).map(intern)
    const width = m + 1
    const dp = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        dp[i * width + j] =
          ai[i] === bi[j]
            ? dp[(i + 1) * width + j + 1] + 1
            : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1])
    let i = 0,
      j = 0
    while (i < n || j < m) {
      const fromI = i,
        fromJ = j
      const equal = i < n && j < m && ai[i] === bi[j]
      if (equal) {
        i++
        j++
      } else if (i < n && (j === m || dp[(i + 1) * width + j] >= dp[i * width + j + 1])) i++
      else j++
      add(start + fromI, start + i, start + fromJ, start + j, !equal)
    }
  }
  add(a.length - tail, a.length, b.length - tail, b.length, false)
  return { left: a, right: b, parts, simplified }
}
