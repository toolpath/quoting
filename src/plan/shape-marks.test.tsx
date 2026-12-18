import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, markShape, type AssemblyBody } from '../api'
import { bodiesNotQuoted, refusalFor, useShapeMarks } from './shape-marks'
import type * as ApiModule from '../api'

/*
  The file's shapes as the assembly's tree lists them not quoted, and a refused mark held for the
  row it was asked from.
*/

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  markShape: vi.fn(),
}))

const PLACED = {
  location: { x: 0, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  refDirection: { x: 1, y: 0, z: 0 },
}

/** A body of the file, of its own shape: a part's, marked, or one not quoted (`partId` null). */
const body = (index: number, partId: string | null, extra: Partial<AssemblyBody> = {}) =>
  ({
    index,
    name: `Body ${index}`,
    shapeIndex: index,
    partId,
    marked: partId !== null,
    made: true,
    ownPartId: partId,
    stockFor: [],
    placements: [PLACED],
    meshStatus: null,
    meshJobId: null,
    ...extra,
  }) satisfies AssemblyBody

describe('bodiesNotQuoted', () => {
  it('lists the shapes with no part or not marked, by shape, their copies a body placed nowhere as one', () => {
    const listed = bodiesNotQuoted([
      body(0, 'bracket'),
      body(1, null, { placements: [PLACED, PLACED] }),
      { ...body(2, null), shapeIndex: 1, placements: [] },
      body(3, 'blank', { marked: false, made: true }),
      body(4, null, { made: false }),
    ])
    expect(
      listed.map(({ shapeIndex, copies, partId, made }) => [shapeIndex, copies, partId, made]),
    ).toEqual([
      [1, 3, null, true],
      [3, 1, 'blank', true],
      [4, 1, null, false],
    ])
  })

  it('leaves out the blank a part marked is cut from, with no part or one not marked', () => {
    const cut = body(1, 'bracket')
    expect(bodiesNotQuoted([body(0, null, { stockFor: ['bracket'] }), cut])).toEqual([])
    expect(
      bodiesNotQuoted([body(0, 'blank', { marked: false, stockFor: ['bracket'] }), cut]),
    ).toEqual([])
    // Cut by a part not marked, it is a body left off, as that part is.
    expect(
      bodiesNotQuoted([body(0, null, { stockFor: ['bracket'] }), { ...cut, marked: false }]).map(
        ({ shapeIndex }) => shapeIndex,
      ),
    ).toEqual([0, 1])
  })
})

describe('a refused mark', () => {
  beforeEach(() => {
    vi.mocked(markShape).mockReset()
  })

  it('is said for the shape and the change it was asked: a mark under the body, not an unmark', () => {
    const refusal = { target: 2, marked: true, message: 'No' }
    expect(refusalFor(refusal, 2, true)).toBe('No')
    expect(refusalFor(refusal, 2, false)).toBeNull()
    expect(refusalFor(refusal, 'all', true)).toBeNull()
  })

  it('is let go as the file’s bodies are read again', async () => {
    vi.mocked(markShape).mockRejectedValue(new ApiError('Not made', 409, { error: 'not_made' }))
    const first = [body(0, 'bracket'), body(1, null)]
    const marks = renderHook(
      ({ bodies }) =>
        useShapeMarks({
          assemblyId: 'frame',
          bodies,
          askUnsend: async () => true,
          reload: () => undefined,
          onChanged: () => undefined,
        }),
      { initialProps: { bodies: first } },
    )
    act(() => marks.result.current.change(1, true))
    await waitFor(() =>
      expect(marks.result.current.refusal).toEqual({
        target: 1,
        marked: true,
        message: 'Not made',
      }),
    )
    marks.rerender({ bodies: first })
    expect(marks.result.current.refusal).not.toBeNull()
    marks.rerender({ bodies: [...first] })
    expect(marks.result.current.refusal).toBeNull()
  })
})
