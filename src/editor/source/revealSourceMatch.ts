// A single text node keeps its layout between match jumps. Range reads never
// split/rewrite that text, touch textarea contents, selection, or native history.
const mirrors = new WeakMap<
  HTMLTextAreaElement,
  { host: HTMLDivElement; text: Text; style: string }
>()
export const SOURCE_MIRROR_CACHE_LIMIT = 2_000_000 // UTF-16 units; one current value, no history.
const properties = [
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-variant',
  'font-stretch',
  'font-feature-settings',
  'font-variation-settings',
  'font-kerning',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'text-indent',
  'text-transform',
  'text-align',
  'tab-size',
  'direction',
  'word-break',
  'line-break',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
]
export function disposeSourceMatchMirror(field: HTMLTextAreaElement) {
  mirrors.get(field)?.host.remove()
  mirrors.delete(field)
}
function sourceMirror(field: HTMLTextAreaElement) {
  if (!field.isConnected) return
  const value = field.value
  const style = getComputedStyle(field)
  const signature = [
    field.clientWidth,
    ...properties.map((name) => style.getPropertyValue(name)),
  ].join('\0')
  let mirror = mirrors.get(field)
  if (!mirror || !mirror.host.isConnected) {
    const host = document.createElement('div')
    host.dataset.sourceMatchMirror = ''
    host.setAttribute('aria-hidden', 'true')
    Object.assign(host.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'break-word',
    })
    const text = document.createTextNode(value)
    host.append(text)
    field.parentElement!.append(host)
    mirror = { host, text, style: '' }
    mirrors.set(field, mirror)
  }
  // Content/width/typography changes invalidate layout; unchanged navigation
  // keeps both the text node and its computed line boxes. Font loads also
  // invalidate the browser's own layout, without keeping a position cache.
  if (mirror.text.data !== value) mirror.text.data = value
  if (mirror.style !== signature) {
    properties.forEach((name) => mirror.host.style.setProperty(name, style.getPropertyValue(name)))
    mirror.host.style.width = `${field.clientWidth}px`
    mirror.style = signature
  }
  return mirror
}

// Use the same wrapped line geometry for the current section and Find. Only
// user scrolling with a visible source outline needs this binary search.
export function sourceHeadingFromScroll(
  field: HTMLTextAreaElement,
  headings: readonly { pos: number }[],
) {
  if (!headings.length) return
  if (field.scrollTop <= 0) return headings[0].pos
  if (field.scrollTop + field.clientHeight >= field.scrollHeight - 1) return headings.at(-1)?.pos
  if (field.textLength > SOURCE_MIRROR_CACHE_LIMIT) return
  const mirror = sourceMirror(field)
  if (!mirror) return
  const range = document.createRange()
  const box = mirror.host.getBoundingClientRect()
  const scale = box.width / field.clientWidth || 1
  const line = box.top + (field.scrollTop + 24) * scale
  let low = 0,
    high = headings.length
  try {
    while (low < high) {
      const mid = (low + high) >>> 1
      const start = headings[mid].pos
      range.setStart(mirror.text, start)
      range.setEnd(mirror.text, start + 1)
      const rect = range.getClientRects()[0]
      if (!rect) return
      if (rect.top <= line) low = mid + 1
      else high = mid
    }
    return headings[Math.max(0, low - 1)].pos
  } finally {
    range.detach()
  }
}

export function revealSourceMatch(field: HTMLTextAreaElement, from: number, to: number) {
  const mirror = sourceMirror(field)
  if (!mirror) return
  const value = field.value
  const range = document.createRange()
  const start = Math.max(0, Math.min(from, value.length))
  range.setStart(mirror.text, start)
  range.setEnd(mirror.text, Math.max(start, Math.min(to, value.length)))
  try {
    const rect = range.getClientRects()[0]
    if (!rect) return
    const box = mirror.host.getBoundingClientRect()
    const scale = box.width / field.clientWidth || 1
    const top = (rect.top - box.top) / scale
    const height = rect.height / scale
    if (top < field.scrollTop || top + height > field.scrollTop + field.clientHeight)
      field.scrollTop = Math.max(0, top - (field.clientHeight - height) / 2)
  } finally {
    range.detach()
    // Oversized documents use a transient mirror, preserving correctness while
    // bounding retained memory. Active-mode/find ownership disposes smaller ones.
    if (value.length > SOURCE_MIRROR_CACHE_LIMIT) disposeSourceMatchMirror(field)
  }
}
