// WebKit selects textarea text without scrolling it into view. Measure only
// when navigating a match; never change value, native history or IME state.
export function revealSourceMatch(field: HTMLTextAreaElement, from: number, to: number) {
  const mirror = document.createElement('div')
  const style = getComputedStyle(field)
  for (const name of [
    'font-family',
    'font-size',
    'font-style',
    'font-weight',
    'font-variant',
    'line-height',
    'letter-spacing',
    'word-spacing',
    'text-indent',
    'text-transform',
    'tab-size',
    'direction',
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
  ])
    mirror.style.setProperty(name, style.getPropertyValue(name))
  Object.assign(mirror.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    visibility: 'hidden',
    pointerEvents: 'none',
    boxSizing: 'border-box',
    width: `${field.clientWidth}px`,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
  })
  mirror.setAttribute('aria-hidden', 'true')
  const marker = document.createElement('span')
  marker.textContent = field.value.slice(from, to) || '\u200b'
  mirror.append(field.value.slice(0, from), marker, field.value.slice(to))
  field.parentElement!.append(mirror)
  try {
    const rect = marker.getClientRects()[0]
    if (!rect) return
    const top = rect.top - mirror.getBoundingClientRect().top
    if (top < field.scrollTop || top + rect.height > field.scrollTop + field.clientHeight)
      field.scrollTop = Math.max(0, top - (field.clientHeight - rect.height) / 2)
  } finally {
    mirror.remove()
  }
}
