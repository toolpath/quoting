import { describe, expect, it } from 'vitest'
import {
  hasFilters,
  NO_FILTERS,
  quoteFilterParams,
  readQuoteFilters,
  withQuoteFilters,
  type QuoteFilters,
} from './quote-filters'

const TAG_A = '00000000-0000-4000-8000-00000000000a'
const TAG_B = '00000000-0000-4000-8000-00000000000b'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c1'
const OLD = '00000000-0000-4000-8000-0000000000dd'

const FILTERS: QuoteFilters = {
  tagIds: [TAG_A, TAG_B],
  status: 'sent',
  customerId: CUSTOMER,
  created: null,
  from: '2026-10-01',
  to: '2026-10-31',
}

describe('the filters in the address', () => {
  it('round-trip beside the search, back on page one, and leave it bare when cleared', () => {
    const params = withQuoteFilters(new URLSearchParams(`q=acme&page=3&tag=${OLD}`), FILTERS)
    expect(params.has('page')).toBe(false)
    expect(readQuoteFilters(new URLSearchParams(params.toString()))).toEqual(FILTERS)
    expect(withQuoteFilters(params, NO_FILTERS).toString()).toBe('q=acme')
  })

  it('ignore what is not a filter: a status, a day or an id that is not one, a repeated tag', () => {
    expect(
      readQuoteFilters(
        new URLSearchParams(
          `status=quoted&from=10/01/2026&to=&tag=${TAG_A}&tag=${TAG_A}&tag=rush&tag=&customer=acme`,
        ),
      ),
    ).toEqual({ ...NO_FILTERS, tagIds: [TAG_A] })
  })

  it('keep a created span relative, and take a span over days a hand-written address also has', () => {
    const params = withQuoteFilters(new URLSearchParams(), {
      ...NO_FILTERS,
      created: 'last_7_days',
    })
    expect(params.toString()).toBe('created=last_7_days')
    expect(
      readQuoteFilters(new URLSearchParams('created=last_30_days&from=2026-10-01&to=2026-10-31')),
    ).toEqual({ ...NO_FILTERS, created: 'last_30_days' })
    expect(readQuoteFilters(new URLSearchParams('created=last_week'))).toEqual(NO_FILTERS)
  })

  it('say whether any is set', () => {
    expect(hasFilters(NO_FILTERS)).toBe(false)
    expect(hasFilters({ ...NO_FILTERS, created: 'today' })).toBe(true)
    expect(hasFilters({ ...NO_FILTERS, to: '2026-10-31' })).toBe(true)
    expect(hasFilters({ ...NO_FILTERS, tagIds: ['a'] })).toBe(true)
  })
})

describe('quoteFilterParams', () => {
  it('bounds the days created by the reader’s own midnights, the last day included', () => {
    const params = quoteFilterParams(FILTERS)
    expect(params.get('createdFrom')).toBe(new Date(2026, 9, 1).toISOString())
    expect(params.get('createdTo')).toBe(new Date(2026, 10, 1).toISOString())
    expect(params.getAll('tag')).toEqual([TAG_A, TAG_B])
    expect(params.get('status')).toBe('sent')
    expect(params.get('customer')).toBe(CUSTOMER)
    expect(quoteFilterParams(NO_FILTERS).toString()).toBe('')
  })

  it.each([
    ['today', new Date(2026, 2, 3)],
    ['last_7_days', new Date(2026, 1, 24, 9, 15)],
    ['last_30_days', new Date(2026, 1, 1, 9, 15)],
    ['last_12_months', new Date(2025, 2, 3, 9, 15)],
  ] as const)('reckons %s as legacy did, back from now with no end', (created, start) => {
    const params = quoteFilterParams({ ...NO_FILTERS, created }, new Date(2026, 2, 3, 9, 15))
    expect(params.get('createdFrom')).toBe(start.toISOString())
    expect(params.has('createdTo')).toBe(false)
  })
})
