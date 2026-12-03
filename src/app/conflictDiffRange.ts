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
