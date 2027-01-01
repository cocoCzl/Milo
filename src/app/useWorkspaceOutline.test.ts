import { describe, expect, it } from 'vitest'
import { outlineGeometry } from './useWorkspaceOutline'

describe('outline width from available space', () => {
  it('reserves room for reading and keeps legacy widths when space permits', () => {
    expect(outlineGeometry(1200, 100, 360).width).toBe(360)
    expect(outlineGeometry(640, 100, 360).width).toBe(220)
    expect(outlineGeometry(640, 100, 0).width).toBe(146)
    expect(outlineGeometry(1050, 100, 0).width).toBe(186)
    expect(outlineGeometry(1200, 100, 0).width).toBe(198)
  })
  it('includes interface zoom when deciding whether to dock', () => {
    expect(outlineGeometry(520, 100, 0).fits).toBe(false)
    expect(outlineGeometry(720, 100, 0).fits).toBe(true)
    expect(outlineGeometry(720, 140, 0).fits).toBe(false)
    expect(outlineGeometry(734, 140, 0).fits).toBe(true)
  })
})
