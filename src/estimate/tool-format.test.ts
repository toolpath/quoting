import { describe, expect, it } from 'vitest'
import {
  chipLoad,
  describeTool,
  humanizeKind,
  mm,
  surfaceSpeed,
  toolLabel,
  toolLibraryNote,
  toolNumber,
} from './tool-format'

describe('humanizeKind', () => {
  it('splits a camel-cased tool-head enum into a sentence-cased phrase', () => {
    expect(humanizeKind('FlatEndmill')).toBe('Flat endmill')
    expect(humanizeKind('BallEndmill')).toBe('Ball endmill')
    expect(humanizeKind('ChamferMill')).toBe('Chamfer mill')
  })

  it('leaves a single word capitalized', () => {
    expect(humanizeKind('DrillBit')).toBe('Drill bit')
    expect(humanizeKind('Tap')).toBe('Tap')
  })

  it('keeps a digit boundary together rather than splitting mid-token', () => {
    expect(humanizeKind('Chamfer2d')).toBe('Chamfer2d')
  })
})

describe('mm', () => {
  it('trims trailing zeros', () => {
    expect(mm(6)).toBe('6 mm')
    expect(mm(6.35)).toBe('6.35 mm')
  })

  it('rounds to three decimals', () => {
    expect(mm(0.12345)).toBe('0.123 mm')
  })
})

describe('surfaceSpeed', () => {
  it('is π·D·n/1000 in m/min', () => {
    // A 10mm tool at 1000 rpm: π·10·1000/1000 = 31.416 m/min.
    expect(surfaceSpeed(10, 1000)).toBeCloseTo(Math.PI * 10, 5)
  })
})

describe('chipLoad', () => {
  it('is feed / (spindle · flutes)', () => {
    // 800 mm/min at 10000 rpm on 4 flutes = 0.02 mm/tooth.
    expect(chipLoad(800, 10000, 4)).toBeCloseTo(0.02, 6)
  })

  it('is null when the spindle or flute count is missing or zero', () => {
    expect(chipLoad(800, 0, 4)).toBeNull()
    expect(chipLoad(800, 10000, 0)).toBeNull()
    expect(chipLoad(800, 10000, undefined)).toBeNull()
  })
})

describe('toolNumber', () => {
  it('pads to two digits so a column lines up, and grows past ninety-nine', () => {
    expect(toolNumber(1)).toBe('@st-01')
    expect(toolNumber(12)).toBe('@st-12')
    expect(toolNumber(100)).toBe('@st-100')
  })

  it('numbers a tool from an uploaded library as one', () => {
    expect(toolNumber(3, 'lt')).toBe('@lt-03')
  })
})

describe('describeTool', () => {
  it('names a tool by its type and diameter', () => {
    const tool = { name: 'em-6', key: 'k', kind: 'BallEndmill', diameter: 3.175, fluteLength: 9 }
    expect(describeTool(tool, 'in')).toBe('Ball endmill · Ø0.125"')
  })
})

describe('toolLabel', () => {
  const tool = { name: 'em-6', key: 'k', kind: 'FlatEndmill', diameter: 6.35, fluteLength: 19 }

  it('names a tool by its number, type and diameter, in the reader’s units', () => {
    expect(toolLabel({ toolNumber: '@st-01', tool, toolName: 'em-6' }, 'mm')).toBe(
      '@st-01 · Flat endmill · Ø6.35 mm',
    )
    expect(toolLabel({ toolNumber: '@st-01', tool, toolName: 'em-6' }, 'in')).toBe(
      '@st-01 · Flat endmill · Ø0.25"',
    )
  })

  it('says when the tool is outside the tool libraries', () => {
    const outside = { ...tool, outsideCrib: { reasons: [] } }
    expect(toolLabel({ toolNumber: '@st-02', tool: outside, toolName: 'em-6' }, 'mm')).toBe(
      '@st-02 · Flat endmill · Ø6.35 mm · outside tool library',
    )
  })

  it('falls back to the kernel’s name on a baseline captured before tools were', () => {
    expect(toolLabel({ toolNumber: '@st-02', tool: null, toolName: 'em-6' }, 'mm')).toBe(
      '@st-02 · em-6',
    )
  })

  it('names a tool from an uploaded library as its library names it', () => {
    const library = {
      ...tool,
      name: '1/4" 3FL Square Endmill',
      library: { name: 'Shop tools', version: 2 },
    }
    expect(toolLabel({ toolNumber: '@lt-03', tool: library, toolName: 'em-6' }, 'mm')).toBe(
      '@lt-03 · 1/4" 3FL Square Endmill',
    )
  })

  it('is null for a line with no tool', () => {
    expect(toolLabel({}, 'mm')).toBeNull()
  })
})

describe('toolLibraryNote', () => {
  const tool = { name: 'em', key: 'k', kind: 'FlatEndmill', diameter: 6, fluteLength: 19 }

  it('says which uploaded library a tool came from, and its version where known', () => {
    expect(toolLibraryNote({ ...tool, library: { name: 'Shop tools', version: 2 } })).toBe(
      'From tool library “Shop tools”, v2',
    )
    expect(toolLibraryNote({ ...tool, library: { name: 'Uploaded library', version: null } })).toBe(
      'From tool library “Uploaded library”',
    )
  })

  it('says nothing of a synthesized tool, or none', () => {
    expect(toolLibraryNote(tool)).toBeNull()
    expect(toolLibraryNote(null)).toBeNull()
  })
})
