import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerQuotes } from './quotes'
import type * as QuotesModule from '../lib/quotes'

const mocks = vi.hoisted(() => ({ workspaceForRequest: vi.fn(), listQuotes: vi.fn() }))

vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/quotes', async (original) => ({
  ...(await original<typeof QuotesModule>()),
  listQuotes: mocks.listQuotes,
}))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const TAG_A = '00000000-0000-4000-8000-0000000000aa'
const TAG_B = '00000000-0000-4000-8000-0000000000bb'
const CUSTOMER = '00000000-0000-4000-8000-0000000000cc'

const list = (query: string) => {
  const app = new Hono()
  registerQuotes(app)
  return app.request(`/api/quotes${query}`)
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: WORKSPACE_ID }, apiKey: 'key' })
  mocks.listQuotes.mockResolvedValue({ quotes: [], total: 0, page: 1, pageCount: 1, pageSize: 25 })
})

const NONE = {
  search: '',
  tagIds: [],
  status: null,
  customerId: null,
  createdFrom: null,
  createdTo: null,
}

describe('GET /api/quotes', () => {
  it.each([
    ['nothing, unfiltered', '', 1, NONE],
    [
      'every filter beside the page and the search',
      `?page=2&q=acme&tag=${TAG_A}&tag=${TAG_B}&tag=${TAG_A}&status=won&customer=${CUSTOMER}` +
        '&createdFrom=2026-10-01T04:00:00.000Z&createdTo=2026-11-01T04:00:00.000Z',
      2,
      {
        search: 'acme',
        tagIds: [TAG_A, TAG_B],
        status: 'won',
        customerId: CUSTOMER,
        createdFrom: new Date('2026-10-01T04:00:00.000Z'),
        createdTo: new Date('2026-11-01T04:00:00.000Z'),
      },
    ],
    [
      'only the ids, status and times that are ones, rather than failing',
      `?tag=rush&tag=${TAG_A}&status=quoted&customer=acme&createdFrom=soon`,
      1,
      { ...NONE, tagIds: [TAG_A] },
    ],
    [
      'Not sent, a status only the list has',
      '?status=not-sent',
      1,
      { ...NONE, status: 'not-sent' },
    ],
  ])('reads %s', async (_, query, page, filters) => {
    expect((await list(query)).status).toBe(200)
    expect(mocks.listQuotes).toHaveBeenCalledWith(WORKSPACE_ID, page, filters)
  })
})
