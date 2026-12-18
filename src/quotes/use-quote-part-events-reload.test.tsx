import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary, QuoteStreamEvent } from '../api'
import { usePartEvents } from './use-quote-part-events'
import type * as ApiModule from '../api'

/** The stream, held open: what the test sends on it is what the hook hears. */
const stream = vi.hoisted(() => ({ send: (_event: unknown): void => undefined }))
const { noteMeshes } = vi.hoisted(() => ({ noteMeshes: vi.fn() }))
vi.mock('../plan/use-assembly-bodies', () => ({ noteMeshes }))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  streamRevisionParts: (
    _ids: ReadonlyArray<string>,
    onEvent: (event: unknown) => void,
    signal: AbortSignal,
  ) =>
    new Promise<void>((resolve) => {
      stream.send = onEvent
      signal.addEventListener('abort', () => resolve())
    }),
}))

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
} as PartSummary
describe('reloading on the stream’s news', () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  const member = {
    ...part,
    assemblyId: 'assembly-1',
    assemblyQuantity: 10,
    noQuote: false,
    count: 1,
    unmarked: false,
  } as PartSummary
  const moved: QuoteStreamEvent = {
    event: 'assembly',
    data: {
      assemblyId: 'assembly-1',
      stage: 'setup',
      approved: false,
      quantity: 12,
      noQuote: false,
      parts: [{ partId: 'part-1', count: 1, marked: true }],
      meshes: [],
    },
  }

  it('reloads once for news gathered together', async () => {
    vi.useFakeTimers()
    const onArrived = vi.fn()
    renderHook(() => usePartEvents(['rev-1'], [member], onArrived))
    await act(async () => {
      stream.send(moved)
      stream.send(moved)
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(onArrived).toHaveBeenCalledOnce()
  })

  it('does not reload for news a read of the page’s own has brought in the meantime', async () => {
    vi.useFakeTimers()
    const onArrived = vi.fn()
    const { rerender } = renderHook(({ parts }) => usePartEvents(['rev-1'], parts, onArrived), {
      initialProps: { parts: [member] },
    })
    await act(async () => {
      stream.send(moved)
    })
    // The page's own write read the quote again, with the new quantity, before the reload was due.
    rerender({ parts: [{ ...member, assemblyQuantity: 12 }] })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(onArrived).not.toHaveBeenCalled()
  })

  it('hands each assembly’s shapes’ meshes to its bodies, news to the quote or not', async () => {
    noteMeshes.mockClear()
    const onArrived = vi.fn()
    renderHook(() => usePartEvents(['rev-1'], [member], onArrived))
    const landed: QuoteStreamEvent = {
      event: 'assembly',
      data: {
        ...moved.data,
        quantity: 10,
        meshes: [{ shapeIndex: 0, meshStatus: 'ready' }],
      },
    }
    await act(async () => {
      stream.send(landed)
      stream.send({ event: 'part', data: { partId: 'part-1' } })
    })
    expect(noteMeshes).toHaveBeenCalledExactlyOnceWith(landed.data)
  })
})
