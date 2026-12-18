import { render } from '@testing-library/react'
import { ToolDrawing } from '@toolpath/tool-drawing'
import type { RotatingToolAssembly } from '@toolpath/tool-support'
import { describe, expect, it } from 'vitest'
import type { SyntheticTool } from './adapter'
import { toDrawable } from './tool-drawing-input'

/*
  The real drawing, unmocked, given what the operation panel gives it: a library tool's assembly
  through `toDrawable`. The panel's own tests check what it hands over; this one checks that what it
  hands over is drawn in its holder.
*/

const ASSEMBLY: RotatingToolAssembly = {
  tool: {
    type: 'solid',
    kind: 'FlatEndmill',
    name: '1/4" 3FL Square Endmill',
    diameter: 6.35,
    fluteLength: 19.05,
    fluteCount: 3,
    shaft: [{ thickness: 44.45, bottomDiameter: 6.35, topDiameter: 6.35 }],
  },
  holder: {
    name: 'CAT40 end mill holder',
    layers: [
      { thickness: 30, bottomDiameter: 20, topDiameter: 25 },
      { thickness: 40, bottomDiameter: 44, topDiameter: 44 },
    ],
    gaugeLength: 60,
  },
  collet: null,
  stickout: 25.4,
  number: 9,
}

const tool: SyntheticTool = {
  name: ASSEMBLY.tool.name,
  key: 'k',
  kind: 'FlatEndmill',
  diameter: 6.35,
  fluteLength: 19,
  stickout: 30,
}

/** The parts the drawing drew, as its sections name them. */
const partsDrawn = (drawable: ReturnType<typeof toDrawable>) => {
  const { container } = render(<ToolDrawing assembly={drawable!} theme="light" caption="" />)
  return new Set(
    [...container.querySelectorAll('[data-part]')].map((each) => each.getAttribute('data-part')),
  )
}

describe('a library tool drawn through the panel’s drawing input', () => {
  it('is drawn in its holder', () => {
    const drawable = toDrawable({
      ...tool,
      library: { name: 'Shop tools', version: 2 },
      assembly: ASSEMBLY,
    })
    expect(drawable).toBe(ASSEMBLY)
    const parts = partsDrawn(drawable)
    expect(parts).toContain('flutes')
    expect(parts).toContain('nose')
  })

  it('draws a tool with no assembly alone, with no holder', () => {
    const parts = partsDrawn(toDrawable(tool))
    expect(parts).toContain('flutes')
    expect(parts).not.toContain('nose')
  })
})
