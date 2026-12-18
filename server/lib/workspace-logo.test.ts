import { encode as encodeJpeg } from 'jpeg-js'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { validLogoBytes } from './workspace-logo'

const pixels = Buffer.from([255, 0, 0, 255])
const pngBytes = (): Buffer => {
  const image = new PNG({ width: 1, height: 1 })
  image.data = Buffer.from(pixels)
  return PNG.sync.write(image)
}

describe('validLogoBytes', () => {
  it('accepts fully decodable PNG and JPEG images', () => {
    const png = pngBytes()
    const jpeg = encodeJpeg({ width: 1, height: 1, data: pixels }).data

    expect(validLogoBytes('image/png', png)).toBe(true)
    expect(validLogoBytes('image/jpeg', jpeg)).toBe(true)
  })

  it('rejects signatures without image data and mismatched MIME types', () => {
    const png = pngBytes()
    expect(validLogoBytes('image/png', png.subarray(0, 8))).toBe(false)
    expect(validLogoBytes('image/jpeg', Buffer.from([0xff, 0xd8, 0xff]))).toBe(false)
    expect(validLogoBytes('image/jpeg', png)).toBe(false)
  })

  it('rejects corrupt PNG data even when its header is intact', () => {
    const png = pngBytes()
    const corrupt = Buffer.from(png)
    corrupt[corrupt.length - 13]! ^= 1
    expect(validLogoBytes('image/png', corrupt)).toBe(false)
  })
})
