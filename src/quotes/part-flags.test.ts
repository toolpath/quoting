import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api'
import { fetchPartFlags, flagPart } from './part-flags'

const fetchMock = vi.fn<(path: string, init: RequestInit) => Promise<Response>>()

/** The server answering `body` with a 200. */
const answers = (body: unknown) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))

const FLAG = { partId: 'p1', note: 'Check the thread', flaggedAt: '2026-12-01T00:00:00.000Z' }

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

describe('fetchPartFlags', () => {
  it('reads the revision’s flags', async () => {
    answers({ flags: [FLAG] })
    expect(await fetchPartFlags('q1', 'r1')).toEqual([FLAG])
    expect(fetchMock.mock.lastCall![0]).toBe('/api/quotes/q1/flags?revisionId=r1')
  })

  it.each([
    ['a row with no date', { flags: [FLAG, { partId: 'p2', note: 'Late' }] }],
    ['a row that is no object', { flags: [FLAG, 'p2'] }],
    ['no list', { flags: FLAG }],
    ['no flags at all', {}],
  ])('refuses an answer with %s rather than pass it on', async (_, body) => {
    answers(body)
    const refusal = fetchPartFlags('q1', 'r1')
    await expect(refusal).rejects.toBeInstanceOf(ApiError)
    await expect(refusal).rejects.toThrow('Something went wrong. Try again.')
  })
})

describe('flagPart', () => {
  it('reads the flag it set', async () => {
    answers({ flag: FLAG })
    expect(await flagPart('p1', 'Check the thread')).toEqual(FLAG)
  })

  it('refuses a flag answered with a note that is no text', async () => {
    answers({ flag: { ...FLAG, note: 7 } })
    await expect(flagPart('p1', 'Check the thread')).rejects.toThrow(
      'Something went wrong. Try again.',
    )
  })
})
