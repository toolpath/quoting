import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssemblyBody, PartSummary } from '../api'
import { IDENTITY } from '../viewer/assembly-items'
import { forgetEngineReads } from './read-queue'
import { forgetAssemblyModels, useAssemblyModels } from './use-assembly-models'
import type * as ApiModule from '../api'

/*
  An assembly's parts as the viewer is handed them: each part's model — its shape's display mesh's
  where that is ready, else its report's — with its copies where its file's bodies place them, one
  at the identity until the bodies land.
*/

const { fetchShapeMesh, fetchPartReport } = vi.hoisted(() => ({
  fetchShapeMesh: vi.fn(),
  fetchPartReport: vi.fn<typeof ApiModule.fetchPartReport>(),
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  fetchPartReport,
  fetchShapeMesh,
}))
vi.mock('@toolpath/viewer/engine', () => ({
  normalizePartReport: (report: unknown) => report,
  displayMeshModel: (mesh: object) => ({ ...mesh, from: 'display mesh' }),
}))

const partOf = (
  id: string,
  count: number,
  state: object = { kind: 'priced', review: 'new', edited: false },
) =>
  ({
    id,
    assemblyId: 'assembly-1',
    directionsVersion: 0,
    analysisJobId: null,
    count,
    state,
  }) as unknown as PartSummary

const MOVED = {
  location: { x: 27, y: 30, z: -3 },
  axis: { x: -1, y: 0, z: 0 },
  refDirection: { x: 0, y: -1, z: 0 },
}
const body = (
  index: number,
  partId: string | null,
  placements: AssemblyBody['placements'],
  stockFor: Array<string> = [],
): AssemblyBody => ({
  index,
  name: `Body ${index + 1}`,
  shapeIndex: 0,
  partId,
  marked: partId !== null,
  made: true,
  ownPartId: null,
  stockFor,
  placements,
  meshStatus: null,
  meshJobId: null,
})

const PARTS = [partOf('l-form', 3), partOf('pin', 1)]

beforeEach(() => {
  vi.clearAllMocks()
  forgetAssemblyModels()
  forgetEngineReads()
  fetchPartReport.mockImplementation(async (partId: string) => ({
    partId,
    meshTriangleCount: 1,
    regions: [{ triangleEnd: 1 }],
  }))
  fetchShapeMesh.mockImplementation(async (path: string) => ({
    meshGlbUrl: `https://storage.example${path}.glb`,
    meshPointCount: 8,
    meshTriangleCount: 12,
    faceTriangleCounts: [12],
  }))
})
afterEach(() => forgetAssemblyModels())

describe('an assembly’s models', () => {
  it('draws each part once at the identity until the bodies land, then each copy', async () => {
    const shown = renderHook(({ bodies }) => useAssemblyModels(PARTS, bodies), {
      initialProps: { bodies: null as ReadonlyArray<AssemblyBody> | null },
    })
    await waitFor(() => expect(shown.result.current.models).toHaveLength(2))
    expect(shown.result.current.models.map(({ id, copies }) => ({ id, copies }))).toEqual([
      {
        id: 'l-form',
        copies: [{ body: null, n: 0, placement: IDENTITY, own: true, stockFor: [] }],
      },
      { id: 'pin', copies: [{ body: null, n: 0, placement: IDENTITY, own: true, stockFor: [] }] },
    ])

    shown.rerender({
      bodies: [body(0, 'l-form', [IDENTITY, MOVED], ['pin']), body(1, 'pin', [IDENTITY])],
    })
    expect(shown.result.current.models.map(({ id, copies }) => ({ id, copies }))).toEqual([
      {
        id: 'l-form',
        copies: [
          { body: 0, n: 0, placement: IDENTITY, own: true, stockFor: ['pin'] },
          { body: 0, n: 1, placement: MOVED, own: false, stockFor: [] },
        ],
      },
      { id: 'pin', copies: [{ body: 1, n: 0, placement: IDENTITY, own: true, stockFor: [] }] },
    ])
  })

  it('draws copies placed alike once: a file read before placements', async () => {
    const bodies = [
      body(0, 'l-form', [IDENTITY]),
      body(1, 'l-form', [IDENTITY]),
      body(2, 'l-form', [IDENTITY]),
    ]
    const shown = renderHook(() => useAssemblyModels(PARTS, bodies))
    await waitFor(() => expect(shown.result.current.models).toHaveLength(2))
    expect(shown.result.current.models[0]!.copies).toEqual([
      { body: 0, n: 0, placement: IDENTITY, own: true, stockFor: [] },
    ])
  })

  describe('drawn from its shape’s display mesh where that is ready', () => {
    const meshed = (
      index: number,
      partId: string | null,
      shapeIndex: number,
      meshJobId = 'mesh-1',
    ): AssemblyBody => ({
      ...body(index, partId, [IDENTITY]),
      shapeIndex,
      meshStatus: 'ready',
      meshJobId,
    })

    it('draws a ready shape’s part from its mesh, read by its path, and the rest from their reports', async () => {
      const bodies = [meshed(0, 'l-form', 0), { ...body(1, 'pin', [IDENTITY]), shapeIndex: 1 }]
      const shown = renderHook(() => useAssemblyModels(PARTS, bodies))
      await waitFor(() => expect(shown.result.current.models).toHaveLength(2))

      expect(shown.result.current.models.map(({ id, model }) => ({ id, model }))).toEqual([
        {
          id: 'l-form',
          model: expect.objectContaining({
            from: 'display mesh',
            meshGlbUrl: 'https://storage.example/api/assemblies/assembly-1/shapes/0/mesh.glb',
            faceTriangleCounts: [12],
          }),
        },
        { id: 'pin', model: expect.objectContaining({ partId: 'pin' }) },
      ])
      expect(fetchShapeMesh).toHaveBeenCalledExactlyOnceWith(
        '/api/assemblies/assembly-1/shapes/0/mesh',
        expect.anything(),
      )
      expect(fetchPartReport.mock.calls.map(([id]) => id)).toEqual(['pin'])
    })

    it('draws a part Toolpath has no model of yet, its shape meshed: one counted 0, never analysed', async () => {
      const blank = partOf('blank', 0, { kind: 'analysis_failed', error: 'Not made.' })
      const shown = renderHook(() => useAssemblyModels([blank], [meshed(0, 'blank', 0)]))
      await waitFor(() => expect(shown.result.current.models).toHaveLength(1))
      expect(shown.result.current.models[0]).toMatchObject({
        id: 'blank',
        count: 0,
        model: { from: 'display mesh' },
      })
      expect(fetchPartReport).not.toHaveBeenCalled()
    })

    it('draws a shape with no part from its mesh as a body, every copy, after the parts', async () => {
      const lid = { ...meshed(2, null, 2), placements: [IDENTITY, MOVED] }
      // Not meshed yet: not drawn, having no report.
      const pending = {
        ...body(3, null, [IDENTITY]),
        shapeIndex: 3,
        meshStatus: 'pending' as const,
      }
      const shown = renderHook(() =>
        useAssemblyModels(
          [partOf('pin', 1)],
          [{ ...body(1, 'pin', [IDENTITY]), shapeIndex: 1 }, lid, pending],
        ),
      )
      await waitFor(() => expect(shown.result.current.models).toHaveLength(2))
      expect(shown.result.current.models[0]).toMatchObject({
        id: 'pin',
        shapeIndex: 1,
        body: false,
      })
      expect(shown.result.current.models[1]).toMatchObject({
        id: 'shape:2',
        count: 2,
        shapeIndex: 2,
        body: true,
        model: { from: 'display mesh' },
        copies: [
          { body: 2, n: 0, placement: IDENTITY, own: false, stockFor: [] },
          { body: 2, n: 1, placement: MOVED, own: false, stockFor: [] },
        ],
      })
      expect(fetchShapeMesh).toHaveBeenCalledExactlyOnceWith(
        '/api/assemblies/assembly-1/shapes/2/mesh',
        expect.anything(),
      )
    })

    it('counts a shape with no part’s copies as the tree does: a body placed nowhere is one', async () => {
      const lid = { ...meshed(2, null, 2), placements: [IDENTITY, MOVED] }
      const unplaced = { ...meshed(3, null, 2), placements: [] }
      const shown = renderHook(() =>
        useAssemblyModels(
          [partOf('pin', 1)],
          [{ ...body(1, 'pin', [IDENTITY]), shapeIndex: 1 }, lid, unplaced],
        ),
      )
      await waitFor(() => expect(shown.result.current.models).toHaveLength(2))
      expect(shown.result.current.models[1]).toMatchObject({ id: 'shape:2', count: 3 })
    })

    it('draws a part not marked as a body of its shape, from its mesh as before', async () => {
      const upload = { ...partOf('upload', 0), unmarked: true } as PartSummary
      const shown = renderHook(() =>
        useAssemblyModels([upload], [{ ...meshed(0, 'upload', 0), marked: false }]),
      )
      await waitFor(() => expect(shown.result.current.models).toHaveLength(1))
      expect(shown.result.current.models[0]).toMatchObject({
        id: 'upload',
        shapeIndex: 0,
        body: true,
        model: { from: 'display mesh' },
      })
    })

    it('switches to its mesh as it lands, its copies kept, and reads a mesh once', async () => {
      const shown = renderHook(({ bodies }) => useAssemblyModels(PARTS, bodies), {
        initialProps: {
          bodies: [
            { ...body(0, 'l-form', [IDENTITY, MOVED]), meshStatus: 'pending' },
          ] as ReadonlyArray<AssemblyBody>,
        },
      })
      await waitFor(() => expect(shown.result.current.models).toHaveLength(2))
      expect(shown.result.current.models[0]!.model).not.toHaveProperty('from')

      shown.rerender({ bodies: [{ ...body(0, 'l-form', [IDENTITY, MOVED]), meshStatus: 'ready' }] })
      await waitFor(() =>
        expect(shown.result.current.models[0]!.model).toMatchObject({ from: 'display mesh' }),
      )
      expect(shown.result.current.models[0]!.copies).toHaveLength(2)

      // Mounted again, it is drawn at once from the mesh read.
      const again = renderHook(() =>
        useAssemblyModels(PARTS, [
          { ...body(0, 'l-form', [IDENTITY, MOVED]), meshStatus: 'ready' },
        ]),
      )
      expect(again.result.current.models[0]?.model).toMatchObject({ from: 'display mesh' })
      expect(fetchShapeMesh).toHaveBeenCalledOnce()
    })

    it('draws a part from its report where its mesh is refused, and asks the mesh no more', async () => {
      fetchShapeMesh.mockRejectedValue(new Error('This body has no display mesh yet.'))
      const bodies = [meshed(0, 'l-form', 0)]
      const shown = renderHook(({ parts }) => useAssemblyModels(parts, bodies), {
        initialProps: { parts: PARTS },
      })
      await waitFor(() => expect(shown.result.current.models).toHaveLength(2))
      expect(shown.result.current.models[0]).toMatchObject({
        id: 'l-form',
        model: { partId: 'l-form' },
      })
      expect(shown.result.current.models[0]!.model).not.toHaveProperty('from')

      // Looked at again, and mounted again: its report, the mesh not asked for again.
      shown.rerender({ parts: [...PARTS] })
      await waitFor(() => expect(shown.result.current.reading).toBe(false))
      const again = renderHook(() => useAssemblyModels(PARTS, bodies))
      await waitFor(() => expect(again.result.current.models).toHaveLength(2))
      expect(fetchShapeMesh).toHaveBeenCalledOnce()
    })

    it('leaves out a part with no report whose mesh is refused, and asks again for a mesh made again', async () => {
      const blank = partOf('blank', 0, { kind: 'analysis_failed', error: 'Not made.' })
      fetchShapeMesh.mockRejectedValueOnce(new Error('Gone.'))
      const shown = renderHook(({ bodies }) => useAssemblyModels([blank], bodies), {
        initialProps: { bodies: [meshed(0, 'blank', 0, 'mesh-1')] },
      })
      await waitFor(() => expect(shown.result.current.reading).toBe(false))
      expect(shown.result.current.models).toEqual([])
      expect(fetchPartReport).not.toHaveBeenCalled()

      // Its shape's mesh asked again: another job, read afresh.
      shown.rerender({ bodies: [meshed(0, 'blank', 0, 'mesh-2')] })
      await waitFor(() => expect(shown.result.current.models).toHaveLength(1))
      expect(fetchShapeMesh).toHaveBeenCalledTimes(2)
    })

    it('reads a mesh made again afresh, not the model of the one before', async () => {
      const first = renderHook(() => useAssemblyModels(PARTS, [meshed(0, 'l-form', 0, 'mesh-1')]))
      await waitFor(() => expect(first.result.current.models).toHaveLength(2))
      first.unmount()
      fetchShapeMesh.mockImplementation(async (path: string) => ({
        meshGlbUrl: `https://storage.example${path}-again.glb`,
        meshPointCount: 8,
        meshTriangleCount: 12,
        faceTriangleCounts: [12],
      }))
      const again = renderHook(() => useAssemblyModels(PARTS, [meshed(0, 'l-form', 0, 'mesh-2')]))
      // Not drawn at once from the old job's model.
      expect(again.result.current.models).toEqual([])
      await waitFor(() =>
        expect(again.result.current.models[0]?.model).toMatchObject({
          meshGlbUrl: 'https://storage.example/api/assemblies/assembly-1/shapes/0/mesh-again.glb',
        }),
      )
      expect(fetchShapeMesh).toHaveBeenCalledTimes(2)
    })

    it('reads a model again once its link may have run out, rather than drawing it at once', async () => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
      try {
        const bodies = [meshed(0, 'l-form', 0)]
        const first = renderHook(() => useAssemblyModels(PARTS, bodies))
        await waitFor(() => expect(first.result.current.models).toHaveLength(2))
        first.unmount()
        // Within ten minutes: drawn at once, nothing read.
        now.mockReturnValue(1_000_000 + 9 * 60_000)
        const soon = renderHook(() => useAssemblyModels(PARTS, bodies))
        expect(soon.result.current.models).toHaveLength(2)
        soon.unmount()
        expect(fetchShapeMesh).toHaveBeenCalledOnce()
        // Past them: read again.
        now.mockReturnValue(1_000_000 + 11 * 60_000)
        const late = renderHook(() => useAssemblyModels(PARTS, bodies))
        expect(late.result.current.models).toEqual([])
        await waitFor(() => expect(late.result.current.models).toHaveLength(2))
        expect(fetchShapeMesh).toHaveBeenCalledTimes(2)
      } finally {
        now.mockRestore()
      }
    })

    it('cuts off a mesh read nobody draws any more, and does not take it for a refusal', async () => {
      let signal: AbortSignal | undefined
      fetchShapeMesh.mockImplementationOnce(
        (_path: string, given: AbortSignal) =>
          new Promise((_resolve, reject) => {
            signal = given
            given.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
          }),
      )
      const bodies = [meshed(0, 'l-form', 0)]
      const first = renderHook(() => useAssemblyModels(PARTS, bodies))
      await waitFor(() => expect(signal).toBeDefined())
      first.unmount()
      expect(signal!.aborted).toBe(true)

      const again = renderHook(() => useAssemblyModels(PARTS, bodies))
      await waitFor(() =>
        expect(again.result.current.models[0]?.model).toMatchObject({ from: 'display mesh' }),
      )
      expect(fetchShapeMesh).toHaveBeenCalledTimes(2)
    })
  })
})
