import { describe, expect, it } from 'vitest'
import { hexToRgb, hsvToHex, hsvToRgb, readChannel, rgbToHex, rgbToHsv } from './color'

describe('color conversions', () => {
  it('reads six hex digits with or without #', () => {
    expect(hexToRgb('#ff8000')).toEqual({ r: 255, g: 128, b: 0 })
    expect(hexToRgb('FF8000')).toEqual({ r: 255, g: 128, b: 0 })
    expect(hexToRgb('#f80')).toBeNull()
    expect(hexToRgb('red')).toBeNull()
  })

  it('writes lowercase hex and clamps channels', () => {
    expect(rgbToHex({ r: 255, g: 128, b: 0 })).toBe('#ff8000')
    expect(rgbToHex({ r: 300, g: -4, b: 15.6 })).toBe('#ff0010')
  })

  it('round-trips through HSV', () => {
    for (const hex of ['#ff0000', '#00ff00', '#0000ff', '#dc2626', '#7e22ce', '#123456']) {
      const rgb = hexToRgb(hex)
      expect(rgb && hsvToHex(rgbToHsv(rgb))).toBe(hex)
    }
    expect(rgbToHsv({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 1, v: 1 })
    expect(hsvToRgb({ h: 240, s: 1, v: 1 })).toEqual({ r: 0, g: 0, b: 255 })
  })

  it('keeps the shown hue for grays, which have none', () => {
    expect(rgbToHsv({ r: 128, g: 128, b: 128 }, 200).h).toBe(200)
    expect(rgbToHsv({ r: 0, g: 0, b: 0 }, 90)).toEqual({ h: 90, s: 0, v: 0 })
  })

  it('reads typed channels only as whole numbers from 0 to 255', () => {
    expect(readChannel('0')).toBe(0)
    expect(readChannel(' 255 ')).toBe(255)
    expect(readChannel('256')).toBeNull()
    expect(readChannel('1.5')).toBeNull()
    expect(readChannel('')).toBeNull()
  })
})
