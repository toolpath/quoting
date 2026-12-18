import { describe, expect, it } from 'vitest'
import {
  carriesFiles,
  MAX_PURCHASE_ORDER_BYTES,
  purchaseOrderFrom,
  purchaseOrderProblem,
} from './purchase-order'

const pdf = { name: 'PO-1042.pdf', type: 'application/pdf', size: 250_000 }

describe('purchaseOrderProblem', () => {
  it('finds nothing wrong with a PDF of a sensible size', () => {
    expect(purchaseOrderProblem(pdf)).toBeNull()
  })

  it('takes a PDF the browser gave no type for, by its name', () => {
    expect(purchaseOrderProblem({ ...pdf, type: '' })).toBeNull()
  })

  it('refuses a file that is not a PDF', () => {
    expect(
      purchaseOrderProblem({ name: 'order.docx', type: 'application/msword', size: 250_000 }),
    ).toBe('Choose a PDF file.')
  })

  it('refuses an empty file', () => {
    expect(purchaseOrderProblem({ ...pdf, size: 0 })).toMatch(/empty/)
  })

  it('refuses a file over the limit, and takes one exactly at it', () => {
    expect(purchaseOrderProblem({ ...pdf, size: MAX_PURCHASE_ORDER_BYTES })).toBeNull()
    expect(purchaseOrderProblem({ ...pdf, size: MAX_PURCHASE_ORDER_BYTES + 1 })).toBe(
      'Choose a PDF no larger than 10 MB.',
    )
  })
})

describe('purchaseOrderFrom', () => {
  it('takes the one PDF that was chosen or dropped', () => {
    expect(purchaseOrderFrom([pdf])).toEqual({ file: pdf })
  })

  it('refuses several files dropped at once, since a quote takes one purchase order', () => {
    expect(purchaseOrderFrom([pdf, { ...pdf, name: 'PO-1043.pdf' }])).toEqual({
      problem: 'Upload one PDF. A quote takes a single purchase order.',
    })
  })

  it('says what is wrong with a single file that cannot be sent', () => {
    expect(purchaseOrderFrom([{ name: 'photo.png', type: 'image/png', size: 250_000 }])).toEqual({
      problem: 'Choose a PDF file.',
    })
  })

  it('asks for a PDF when a drop carried no file at all', () => {
    expect(purchaseOrderFrom([])).toEqual({ problem: 'Choose a PDF file.' })
  })
})

describe('carriesFiles', () => {
  it('is true for a file dragged in from the desktop', () => {
    expect(carriesFiles(['Files'])).toBe(true)
    expect(carriesFiles(['text/plain', 'Files'])).toBe(true)
  })

  it('is false for dragged text or a link, which the page leaves to the browser', () => {
    expect(carriesFiles(['text/plain', 'text/uri-list'])).toBe(false)
    expect(carriesFiles([])).toBe(false)
  })
})
