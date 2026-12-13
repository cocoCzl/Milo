import { afterEach, expect, it, vi } from 'vitest'
import { repairFlowchartViewport } from './mermaidViewport'
const cropped =
  '<svg xmlns="http://www.w3.org/2000/svg" class="flowchart" width="100%" style="max-width:213.496px" viewBox="-55.832 -32.5 213.496 73"><g transform="translate(55.832,32.5)"><rect x="-47.832" y="-24.5" width="95.664" height="49"/></g></svg>'
function measure(bounds: { x: number; y: number; width: number; height: number }) {
  const getBBox = vi.fn(() => bounds)
  Object.defineProperty(SVGElement.prototype, 'getBBox', { configurable: true, value: getBBox })
  return getBBox
}
afterEach(() => {
  delete (SVGElement.prototype as unknown as { getBBox?: unknown }).getBBox
  document.body.replaceChildren()
})
it('repairs the observed cropped viewport from the complete measured snapshot, preserving drawing transforms', () => {
  measure({ x: 8, y: 8, width: 231.9765625, height: 49 })
  const result = repairFlowchartViewport(cropped)
  const parsed = new DOMParser().parseFromString(result, 'image/svg+xml').documentElement
  expect(parsed.getAttribute('viewBox')).toBe('0 0 247.9765625 65')
  expect(parsed.getAttribute('style')).toContain('247.9765625px')
  expect(parsed.querySelector('g')?.getAttribute('transform')).toBe('translate(55.832,32.5)')
  expect(document.body.children).toHaveLength(0)
})
it('preserves a correctly measured viewport byte-for-byte and leaves other diagram types alone', () => {
  const getBBox = measure({ x: 8, y: 8, width: 231.9765625, height: 49 })
  const valid = cropped.replace('-55.832 -32.5 213.496 73', '0 0 247.9765625 65')
  expect(repairFlowchartViewport(valid)).toBe(valid)
  expect(repairFlowchartViewport('<svg class="sequenceDiagram"/>')).toBe(
    '<svg class="sequenceDiagram"/>',
  )
  expect(getBBox).toHaveBeenCalledTimes(1)
  expect(document.body.children).toHaveLength(0)
})
it('removes its measuring DOM if native geometry measurement throws', () => {
  const getBBox = measure({ x: 0, y: 0, width: 0, height: 0 })
  getBBox.mockImplementationOnce(() => {
    throw new Error('native measurement failed')
  })
  expect(() => repairFlowchartViewport(cropped)).toThrow('native measurement failed')
  expect(document.body.children).toHaveLength(0)
})
it.each(['<foreignObject/>', '<image href="https://invalid.test/image.svg"/>', '<svg/>'])(
  'leaves flowcharts containing %s unchanged without mounting them',
  (child) => {
    const getBBox = measure({ x: 8, y: 8, width: 232, height: 49 })
    const input = cropped.replace('</svg>', `${child}</svg>`)
    expect(repairFlowchartViewport(input)).toBe(input)
    expect(getBBox).not.toHaveBeenCalled()
    expect(document.body.children).toHaveLength(0)
  },
)
