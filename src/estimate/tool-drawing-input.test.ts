import { describe, expect, it } from 'vitest'
import type { SyntheticTool } from './adapter'
import { isDrawnKind, toDrawnTool } from './tool-drawing-input'

const tool = (over: Partial<SyntheticTool> & Pick<SyntheticTool, 'kind'>): SyntheticTool => ({
  name: 'T',
  key: 'k',
  diameter: 6,
  fluteLength: 20,
  ...over,
})

describe('toDrawnTool', () => {
  it('reads an endmill as the kernel summarised it', () => {
    const drawn = toDrawnTool(tool({ kind: 'FlatEndmill' }))
    expect(drawn).toMatchObject({
      type: 'solid',
      kind: 'FlatEndmill',
      name: 'T',
      diameter: 6,
      fluteLength: 20,
    })
  })

  it('draws a face mill as the insert tool it is', () => {
    const drawn = toDrawnTool(tool({ kind: 'FaceEndmill' }))
    expect(drawn?.type).toBe('insert')
    expect(drawn?.kind).toBe('FaceEndmill')
  })

  it('carries the corner radius of a bull nose', () => {
    expect(toDrawnTool(tool({ kind: 'RadiusEndmill', cornerRadius: 1.5 }))).toMatchObject({
      kind: 'RadiusEndmill',
      cornerRadius: 1.5,
    })
  })

  it('carries a drill’s point angle', () => {
    expect(toDrawnTool(tool({ kind: 'DrillBit', tipAngleDeg: 135 }))).toMatchObject({
      kind: 'DrillBit',
      tipAngleDeg: 135,
    })
  })

  it('records how a tap makes its thread, by its kind', () => {
    expect(toDrawnTool(tool({ kind: 'FormingTap' }))?.kind).toBe('FormingTap')
    expect(toDrawnTool(tool({ kind: 'CuttingTap' }))?.kind).toBe('CuttingTap')
  })

  it('returns null for a kind with no honest silhouette', () => {
    // The drawing has no generator of their own for these — the panel shows the numbers rather
    // than a borrowed shape.
    expect(toDrawnTool(tool({ kind: 'ThreadMill' }))).toBeNull()
    expect(toDrawnTool(tool({ kind: 'DovetailCutter', undercutReach: 2 }))).toBeNull()
    expect(toDrawnTool(tool({ kind: 'CornerRoundingMill', roundingRadius: 1 }))).toBeNull()
    expect(toDrawnTool(tool({ kind: 'not a kind' }))).toBeNull()
    expect(isDrawnKind('ThreadMill')).toBe(false)
    expect(isDrawnKind('FlatEndmill')).toBe(true)
  })

  it('returns null for a point angle that describes no cone', () => {
    expect(toDrawnTool(tool({ kind: 'DrillBit', tipAngleDeg: 0 }))).toBeNull()
  })
})
