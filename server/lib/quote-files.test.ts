import { describe, expect, it } from 'vitest'
import { namedForPart, previewTypeOf, quoteFileFilename } from './quote-files'

describe('quoteFileFilename', () => {
  it.each([
    ['/home/me/drawings/bracket rev A.DWG', 'bracket_rev_A.DWG'],
    ['C:\\scans\\po.pdf', 'po.pdf'],
    ['README', 'README'],
    [`${'a'.repeat(300)}.step`, `${'a'.repeat(100)}.step`],
    ['.pdf', 'file'],
    ['', 'file'],
  ])('keeps %s as %s', (name, kept) => {
    expect(quoteFileFilename(name)).toBe(kept)
  })
})

describe('namedForPart', () => {
  it.each([
    ['Bracket.PDF', 'bracket'],
    ['bracket.pdf', 'Bracket.step'],
    ['C:\\drawings\\bracket.pdf', 'bracket'],
    ['  Bracket .pdf ', ' bracket '],
    ['bracket', 'Bracket'],
    ['Bracket v1.2.pdf', 'Bracket v1.2'],
  ])('links %s to a part named %s', (uploaded, partName) => {
    expect(namedForPart(uploaded, partName)).toBe(true)
  })

  it.each([
    ['bracket-drawing.pdf', 'bracket'],
    ['.pdf', ''],
  ])('does not link %s to a part named %s', (uploaded, partName) => {
    expect(namedForPart(uploaded, partName)).toBe(false)
  })
})

describe('previewTypeOf', () => {
  it.each([
    [[0x25, 0x50, 0x44, 0x46, 0x2d, 0x31], 'application/pdf'],
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png'],
    [[0xff, 0xd8, 0xff], 'image/jpeg'],
    [[0x89, 0x50, 0x4e, 0x47], null],
    [[0xff, 0xd8], null],
    [[...new TextEncoder().encode('<svg/>')], null],
  ])('reads %j as %s', (bytes, type) => {
    expect(previewTypeOf(new Uint8Array(bytes))).toBe(type)
  })
})
