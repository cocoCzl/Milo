import { afterEach, expect, it, vi } from 'vitest'
import {
  disposeSourceMatchMirror,
  revealSourceMatch,
  SOURCE_MIRROR_CACHE_LIMIT,
} from './revealSourceMatch'
afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})
function fieldWithGeometry() {
  const field = document.createElement('textarea')
  field.value = '中文\nneedle'
  Object.defineProperties(field, {
    clientWidth: { value: 400, configurable: true },
    clientHeight: { value: 100 },
  })
  document.body.append(field)
  vi.spyOn(document, 'createRange').mockReturnValue({
    setStart: vi.fn(),
    setEnd: vi.fn(),
    getClientRects: () => [{ top: 300, height: 20 }],
    detach: vi.fn(),
  } as unknown as Range)
  return field
}
it('reuses one text node without touching value or selection, invalidates content/width/type, and disposes explicitly', () => {
  const field = fieldWithGeometry()
  field.setSelectionRange(3, 9)
  const valueSetter = vi.spyOn(HTMLTextAreaElement.prototype, 'value', 'set')
  revealSourceMatch(field, 3, 9)
  const mirror = document.querySelector<HTMLElement>('[data-source-match-mirror]')!
  const text = mirror.firstChild
  revealSourceMatch(field, 0, 2)
  expect(document.querySelectorAll('[data-source-match-mirror]')).toHaveLength(1)
  expect(mirror.firstChild).toBe(text)
  expect([field.selectionStart, field.selectionEnd]).toEqual([3, 9])
  expect(valueSetter).not.toHaveBeenCalled()
  field.value = 'changed 中文'
  Object.defineProperty(field, 'clientWidth', { value: 300 })
  field.style.fontSize = '22px'
  revealSourceMatch(field, 0, 7)
  expect(mirror.textContent).toBe(field.value)
  expect(mirror.style.width).toBe('300px')
  expect(mirror.style.fontSize).toBe('22px')
  disposeSourceMatchMirror(field)
  expect(mirror.isConnected).toBe(false)
})
it('normalizes viewport geometry under interface zoom', () => {
  const field = fieldWithGeometry()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    top: 0,
    width: 800,
  } as DOMRect)
  revealSourceMatch(field, 3, 9)
  expect(field.scrollTop).toBe(105) // top 150, line 10, viewport 100
})
it('does not retain an oversized mirror or detached field', () => {
  const field = fieldWithGeometry()
  field.value = 'a'.repeat(SOURCE_MIRROR_CACHE_LIMIT + 1)
  revealSourceMatch(field, 0, 1)
  expect(document.querySelector('[data-source-match-mirror]')).toBeNull()
  field.remove()
  revealSourceMatch(field, 0, 1)
  expect(document.querySelector('[data-source-match-mirror]')).toBeNull()
})
