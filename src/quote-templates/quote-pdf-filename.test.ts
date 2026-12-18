import { describe, expect, it } from 'vitest'
import { quotePdfFilename } from './quote-pdf'

describe('quotePdfFilename', () => {
  it('names the file after the quote reference', () => {
    expect(quotePdfFilename('Q-1042')).toBe('Q-1042.pdf')
  })

  it('keeps only characters that are safe in a file name and a header', () => {
    expect(quotePdfFilename('Q 1042 / "A"')).toBe('Q-1042-A-.pdf')
  })

  it('names a quote with no reference plainly', () => {
    expect(quotePdfFilename(null)).toBe('quote.pdf')
  })
})
