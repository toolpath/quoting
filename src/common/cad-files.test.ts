import { describe, expect, it } from 'vitest'
import { isCadFile } from './cad-files'

describe('isCadFile', () => {
  /** The file extensions the Engine accepts for an uploaded CAD source. */
  const engineExtensions = [
    'step',
    'stp',
    'x_t',
    'x_b',
    'xmt_txt',
    'xmt_bin',
    'sldprt',
    'catpart',
    'prt',
    'igs',
    'iges',
    'ipt',
    'par',
    'sat',
    'sab',
    '3dm',
  ]

  it.each(engineExtensions)('accepts .%s, in either case', (extension) => {
    expect(isCadFile({ name: `bracket.${extension}` })).toBe(true)
    expect(isCadFile({ name: `bracket.${extension.toUpperCase()}` })).toBe(true)
  })

  it.each(['bracket.stl', 'bracket.3mf', 'bracket.obj', 'drawing.pdf', 'step'])(
    'refuses %s',
    (name) => {
      expect(isCadFile({ name })).toBe(false)
    },
  )
})
