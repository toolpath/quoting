import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { retryPart, type PartSummary, type QuoteAssemblyEvent, type QuotePartEvent } from '../api'
import { isAssemblyNews, isNews, isStreamNews, usePartEvents } from './use-quote-part-events'

const part = {
  id: 'part-1',
  stage: 'setup',
  state: { kind: 'priced', review: 'new', edited: true },
  plan: 'not-requested',
  estimate: 'not-requested',
  size: '10 x 10 x 10 mm',
  sizeMm: { length: 10, width: 10, height: 10 },
  stockVersion: 1,
  directionsPending: false,
  directionsVersion: 0,
  planned: false,
  resultsVersion: 'run-1',
} as PartSummary
const event: QuotePartEvent = {
  partId: part.id,
  stage: part.stage,
  state: part.state,
  plan: part.plan,
  estimate: part.estimate,
  sized: true,
  stockVersion: 1,
  directionsPending: false,
  directionsVersion: 0,
  planned: false,
  resultsVersion: 'run-1',
}

describe('part event refreshes', () => {
  it('refreshes a run that lands as the last did, its pending phases missed', () => {
    expect(isNews({ ...event, resultsVersion: 'run-2' }, part)).toBe(true)
    // A server that does not say it is no news of itself.
    expect(isNews({ ...event, resultsVersion: null }, part)).toBe(false)
  })
  it('refreshes another stock save even when the part is already dirty', () => {
    expect(isNews({ ...event, stockVersion: 2 }, part)).toBe(true)
  })
  it('does not refresh an identical event or an unknown part', () => {
    expect(isNews(event, part)).toBe(false)
    expect(isNews(event, undefined)).toBe(false)
  })
  it('still refreshes state and size changes', () => {
    expect(isNews({ ...event, state: { kind: 'updating' } }, part)).toBe(true)
    expect(isNews({ ...event, sized: false }, part)).toBe(true)
  })
  it('refreshes a move, and a plan or estimate that is pending or available', () => {
    expect(isNews({ ...event, stage: 'estimate' }, part)).toBe(true)
    expect(isNews({ ...event, plan: 'pending' }, part)).toBe(true)
    expect(isNews({ ...event, estimate: 'available' }, part)).toBe(true)
  })
  it('refreshes when added directions finish analyzing, even unseen while pending', () => {
    expect(isNews(event, { ...part, directionsPending: true })).toBe(true)
    expect(isNews({ ...event, directionsVersion: 1 }, part)).toBe(true)
  })
  it('refreshes when the plan is built before its times', () => {
    expect(isNews({ ...event, planned: true }, part)).toBe(true)
  })
})

describe('assembly event refreshes', () => {
  /** The upload's first part, in Plan Part, alone in its assembly ×1, ten of it quoted. */
  const member = {
    ...part,
    assemblyId: 'assembly-1',
    assemblyQuantity: 10,
    noQuote: false,
    count: 1,
    unmarked: false,
  } as PartSummary
  const assembly: QuoteAssemblyEvent = {
    assemblyId: 'assembly-1',
    stage: 'setup',
    approved: false,
    quantity: 10,
    noQuote: false,
    parts: [{ partId: 'part-1', count: 1, marked: true }],
    meshes: [],
  }

  it('does not refresh an assembly as the page holds it, or one it shows no part of', () => {
    expect(isAssemblyNews(assembly, [member])).toBe(false)
    expect(isAssemblyNews({ ...assembly, assemblyId: 'other' }, [member])).toBe(false)
  })

  it('refreshes a move, a quantity, No quote and a count', () => {
    expect(isAssemblyNews({ ...assembly, stage: 'estimate' }, [member])).toBe(true)
    expect(isAssemblyNews({ ...assembly, quantity: 12 }, [member])).toBe(true)
    expect(isAssemblyNews({ ...assembly, noQuote: true }, [member])).toBe(true)
    expect(
      isAssemblyNews({ ...assembly, parts: [{ partId: 'part-1', count: 0, marked: true }] }, [
        member,
      ]),
    ).toBe(true)
  })

  it('refreshes a part marked or unmarked, though its count reads the same', () => {
    const unmarked = { ...member, unmarked: true, count: 0 } as PartSummary
    expect(
      isAssemblyNews({ ...assembly, parts: [{ partId: 'part-1', count: 0, marked: true }] }, [
        unmarked,
      ]),
    ).toBe(true)
    expect(
      isAssemblyNews({ ...assembly, parts: [{ partId: 'part-1', count: 0, marked: false }] }, [
        unmarked,
      ]),
    ).toBe(false)
  })

  it('refreshes a sibling made when the file is read, and a part deleted', () => {
    const sibling = { partId: 'part-2', count: 3, marked: true }
    expect(isAssemblyNews({ ...assembly, parts: [...assembly.parts, sibling] }, [member])).toBe(
      true,
    )
    expect(isAssemblyNews(assembly, [member, { ...member, id: 'part-2', count: 3 }])).toBe(true)
  })

  it('reads each event by its kind', () => {
    expect(isStreamNews({ event: 'part', data: { ...event, stage: 'estimate' } }, [member])).toBe(
      true,
    )
    expect(isStreamNews({ event: 'assembly', data: { ...assembly, quantity: 2 } }, [member])).toBe(
      true,
    )
    expect(isStreamNews({ event: 'assembly', data: assembly }, [member])).toBe(false)
  })
})

describe('usePartEvents', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('reopens its stream at once when this tab sends a job, and only then', async () => {
    vi.useFakeTimers()
    let status = 200
    const fetchMock = vi.fn((path: string, init: RequestInit) =>
      path.startsWith('/api/events')
        ? // A stream stays open until it is closed.
          new Promise<Response>((_, reject) => {
            init.signal!.addEventListener('abort', () =>
              reject(new Error('aborted', { cause: init.signal!.reason })),
            )
          })
        : Promise.resolve(new Response(JSON.stringify({ jobId: 'job-1' }), { status })),
    )
    vi.stubGlobal('fetch', fetchMock)
    const streams = (): Array<AbortSignal> =>
      fetchMock.mock.calls
        .filter(([path]) => path.startsWith('/api/events'))
        .map(([, init]) => init.signal!)

    const { unmount } = renderHook(() => usePartEvents(['rev-1'], [part], () => {}))
    expect(streams()).toHaveLength(1)

    await act(() => retryPart(part.id))
    expect(streams()).toHaveLength(2)
    expect(streams()[0]!.aborted).toBe(true)
    // The stream closed to reopen is not reopened again after the backoff.
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(streams()).toHaveLength(2)

    status = 500
    await act(() => expect(retryPart(part.id)).rejects.toThrow('Something went wrong. Try again.'))
    expect(streams()).toHaveLength(2)

    unmount()
    expect(streams()[1]!.aborted).toBe(true)
    status = 200
    await retryPart(part.id)
    expect(streams()).toHaveLength(2)
  })
})
