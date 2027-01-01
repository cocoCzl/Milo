// Included only in the separate disposable diagnostics build. No input,
// content, focus or selection changes. Only named navigation keys are logged.
let sequence = 0
const source = () => document.querySelector('textarea[aria-label="B.md Markdown 源码（完整文件）"]')
const observe = (event, phase) => {
  const field = source()
  if (!field || !field.isConnected || field.closest('[hidden]')) return
  if (event.type.startsWith('key') && !['Control', 'End'].includes(event.key)) return
  if (
    document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label') !==
    'B.md'
  )
    return
  void window.__TAURI_INTERNALS__.invoke('record_open_profile', {
    record: {
      kind: 'source-focus',
      sequence: ++sequence,
      time: Date.now(),
      clock: performance.now(),
      phase,
      event: event.type,
      target:
        event.target === field
          ? 'source'
          : event.target === window
            ? 'window'
            : event.target === document
              ? 'document'
              : 'other',
      key: event.key,
      code: event.code,
      trusted: event.isTrusted,
      ctrl: event.ctrlKey,
      prevented: event.defaultPrevented,
      documentFocus: document.hasFocus(),
      active: document.activeElement === field,
      element: document.activeElement?.tagName,
      start: field.selectionStart,
      end: field.selectionEnd,
      length: field.value.length,
    },
  })
}
for (const type of ['focus', 'blur', 'keydown', 'keyup', 'selectionchange']) {
  window.addEventListener(
    type,
    (event) => {
      observe(event, 'capture')
      queueMicrotask(() => observe(event, 'microtask'))
      requestAnimationFrame(() => observe(event, 'frame'))
    },
    { capture: true, passive: true },
  )
}
