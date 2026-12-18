import { describe, expect, it } from 'vitest'
import type { PendingImportView, QuoteSummary } from '../api'
import { importOptions, initialForm } from './import-options'

const view = (customerId: string | null = null): PendingImportView => ({
  id: 'pending',
  from: '"Ada Lovelace" <ada@shop.example>',
  createdAt: '2026-11-13T00:00:00.000Z',
  files: [
    { index: 0, name: 'bracket.step', size: 13, contentType: '', kind: 'part' },
    { index: 1, name: 'bracket.pdf', size: 18, contentType: 'application/pdf', kind: 'file' },
  ],
  sender: { email: 'ada@shop.example', firstName: 'Ada', lastName: 'Lovelace', companyName: null },
  customerId,
})

describe('importOptions', () => {
  it.each([
    ['a new sender', null],
    ['a customer on file', 'customer'],
  ])('sends none for a form left as it opened, for %s', (_, customerId) => {
    const pending = view(customerId)
    expect(importOptions(pending, initialForm(pending))).toEqual({})
  })

  it('sends only what was changed', () => {
    const pending = view()
    const form = initialForm(pending)
    const options = importOptions(pending, {
      ...form,
      customer: { ...form.customer, companyName: 'Analytical Engines' },
      reference: ' RFQ-1 ',
      dueAt: '2026-12-01',
      files: [
        {
          ...form.files[0]!,
          name: 'Bracket A',
          materialId: 'steel',
          machineProfileId: 'mill',
          estimateProfileId: 'rush',
        },
        { ...form.files[1]!, include: false },
      ],
    })

    expect(options).toEqual({
      customer: { ...form.customer, companyName: 'Analytical Engines' },
      reference: 'RFQ-1',
      dueAt: '2026-12-01',
      files: [
        {
          index: 0,
          name: 'Bracket A',
          materialId: 'steel',
          machineProfileId: 'mill',
          estimateProfileId: 'rush',
        },
        { index: 1, include: false },
      ],
    })
  })

  it('sends a part’s process only where one other than the default is chosen, none as null', () => {
    const pending = view()
    const form = initialForm(pending)
    expect(form.files[0]?.processId).toBeNull()
    const withProcess = (processId: string | null) =>
      importOptions(pending, { ...form, files: [{ ...form.files[0]!, processId }, form.files[1]!] })
    expect(withProcess(null)).toEqual({})
    expect(withProcess('three-axis')).toEqual({ files: [{ index: 0, processId: 'three-axis' }] })
    expect(withProcess('')).toEqual({ files: [{ index: 0, processId: null }] })
  })

  it('sends a part made a file without its part settings', () => {
    const pending = view()
    const form = initialForm(pending)
    const files = [
      { ...form.files[0]!, kind: 'file' as const, materialId: 'steel', estimateProfileId: 'rush' },
      form.files[1]!,
    ]

    expect(importOptions(pending, { ...form, files })).toEqual({
      files: [{ index: 0, kind: 'file' }],
    })
  })

  it('sends an existing quote without a new quote’s fields, once one is chosen', () => {
    const pending = view('customer')
    const form = { ...initialForm(pending), into: 'existing' as const, reference: 'RFQ-1' }

    expect(importOptions(pending, form)).toBe('Choose a quote.')
    expect(
      importOptions(pending, {
        ...form,
        quote: { id: 'quote', tags: [] } as unknown as QuoteSummary,
      }),
    ).toEqual({
      quoteId: 'quote',
    })
  })

  it('sends a new quote’s estimate profile, and none for an existing quote', () => {
    const pending = view()
    const form = { ...initialForm(pending), estimateProfileId: 'rush' }

    expect(importOptions(pending, form)).toEqual({ estimateProfileId: 'rush' })
    expect(
      importOptions(pending, {
        ...form,
        into: 'existing',
        quote: { id: 'quote', tags: [] } as unknown as QuoteSummary,
      }),
    ).toEqual({ quoteId: 'quote' })
  })

  it('sends the tags chosen for a new quote or an existing one', () => {
    const pending = view()
    const tags = [
      { id: 'rush', name: 'Rush', color: 'red' as const },
      { id: 'aero', name: 'Aerospace', color: 'blue' as const },
    ]
    const form = { ...initialForm(pending), tags }

    expect(importOptions(pending, form)).toEqual({ tagIds: ['rush', 'aero'] })
    expect(
      importOptions(pending, {
        ...form,
        into: 'existing',
        quote: { id: 'quote', tags: [] } as unknown as QuoteSummary,
      }),
    ).toEqual({ quoteId: 'quote', tagIds: ['rush', 'aero'] })
  })

  it('sends only changes to an existing quote’s tags', () => {
    const pending = view()
    const old = { id: 'old', name: 'Old', color: 'red' as const }
    const added = { id: 'new', name: 'New', color: 'blue' as const }
    const form = {
      ...initialForm(pending),
      into: 'existing' as const,
      quote: { id: 'quote', tags: [old] } as QuoteSummary,
      tags: [added],
    }
    expect(importOptions(pending, form)).toEqual({
      quoteId: 'quote',
      tagIds: ['new'],
      removeTagIds: ['old'],
    })
  })
})
