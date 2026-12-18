import { describe, expect, it } from 'vitest'
import { attachmentName } from './download'

describe('attachmentName', () => {
  it('reads the name the server gave the file', () => {
    expect(attachmentName('attachment; filename="Q-1042.pdf"', 'quote.pdf')).toBe('Q-1042.pdf')
  })

  it('falls back when the server named nothing', () => {
    expect(attachmentName(null, 'quote.pdf')).toBe('quote.pdf')
    expect(attachmentName('attachment', 'quote.pdf')).toBe('quote.pdf')
  })
})
