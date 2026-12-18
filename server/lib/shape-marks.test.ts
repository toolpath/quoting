import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendsSettled } from './detached-sends'
import { markShapes, NO_SUCH_BODY, NOT_MADE_AT_TOOLPATH, unmarkShape } from './shape-marks'
import { log } from '../log'
import type * as ShapeMeshes from './shape-meshes'

/*
  Marking and unmarking an assembly's shapes, under the hold. On Postgres, with the parts made and
  linked as they are, `assembly-shapes.integration.test.ts`.
*/

const mocks = vi.hoisted(() => ({
  /** The assembly as it stands under the hold, or a failure the write answers. */
  assembly: vi.fn(),
  parts: vi.fn<() => Promise<unknown>>(),
  shapes: vi.fn<() => Promise<unknown>>(),
  update: vi.fn(),
  withdraw: vi.fn(),
  unsendForChange: vi.fn(),
  insertShapeParts:
    vi.fn<
      (
        manager: unknown,
        part: unknown,
        shapes: Array<{ shapeIndex: number; hold: string }>,
        stock: unknown,
        after: number,
      ) => Promise<Array<{ id: string; shapeIndex: number | null }>>
    >(),
  linkShapes: vi.fn(),
  shapeStock: vi.fn(),
  startFirstRun:
    vi.fn<
      (
        workspaceId: string,
        apiKey: string,
        part: { id: string },
        enginePartId: string,
        hold: string,
        waiting: ReadonlyArray<string>,
      ) => Promise<unknown>
    >(),
  runForPart:
    vi.fn<(workspaceId: string, apiKey: string, part: { id: string }) => Promise<unknown>>(),
  findWorkspacePart: vi.fn(),
  fillPartSize: vi.fn(),
}))

type Row = Record<string, unknown> & { id: string; shapeIndex: number | null; position: number }

vi.mock('../data/entities/part', () => ({
  Part: Object.assign(class Part {}, {
    // The upload's row: the part of the lowest shape, as ordered.
    findOne: async () =>
      ((await mocks.parts()) as Array<Row>)
        .filter((part) => part.shapeIndex !== null)
        .sort((a, b) => (a.shapeIndex ?? 0) - (b.shapeIndex ?? 0))[0] ?? null,
  }),
}))
vi.mock('../data/entities/assembly-shape', () => ({ AssemblyShape: class AssemblyShape {} }))
const manager = {
  find: async (entity: { name: string }) =>
    entity.name === 'AssemblyShape' ? mocks.shapes() : mocks.parts(),
  findOneBy: async (_entity: unknown, { shapeIndex }: { shapeIndex: number }) =>
    ((await mocks.shapes()) as Array<{ shapeIndex: number }>).find(
      (shape) => shape.shapeIndex === shapeIndex,
    ) ?? null,
  update: mocks.update,
}
vi.mock('./assembly-approvals', () => ({ withdrawApproval: mocks.withdraw }))
vi.mock('./assemblies', () => ({
  writeAssembly: async (
    _workspace: string,
    _id: string,
    write: (m: typeof manager, assembly: unknown) => unknown,
  ) => {
    const assembly = mocks.assembly()
    return typeof assembly === 'string' ? assembly : write(manager, assembly)
  },
}))
vi.mock('./assembly-shapes', () => ({ linkShapes: mocks.linkShapes }))
vi.mock('./workspace-records', () => ({ findWorkspacePart: mocks.findWorkspacePart }))
vi.mock('./part-pipeline', () => ({
  runForPart: mocks.runForPart,
  shapeStock: mocks.shapeStock,
  startFirstRun: mocks.startFirstRun,
}))
vi.mock('./shape-meshes', async (importOriginal) => ({
  fillPartSize: mocks.fillPartSize,
  inTurns: (await importOriginal<typeof ShapeMeshes>()).inTurns,
}))
vi.mock('./shape-parts', () => ({ insertShapeParts: mocks.insertShapeParts }))
vi.mock('./revision-holds', () => ({ unsendForChange: mocks.unsendForChange }))

/** A part of the assembly, of shape `shapeIndex` (its body the same index), ×1. */
const part = (id: string, shapeIndex: number, over: Record<string, unknown> = {}): Row => ({
  id,
  assemblyId: 'assembly-1',
  revisionId: 'rev-1',
  name: id,
  shapeIndex,
  bodyIndex: shapeIndex,
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null,
  unmarked: false,
  machiningStock: null,
  position: shapeIndex,
  materialId: 'steel',
  ...over,
})

/** A shape of the file, its part as linked, its Toolpath part made. */
const shape = (shapeIndex: number, partId: string | null, over: Record<string, unknown> = {}) => ({
  id: `shape-${shapeIndex}`,
  assemblyId: 'assembly-1',
  shapeIndex,
  bodyIndex: shapeIndex,
  name: `Body ${shapeIndex}`,
  count: 1,
  enginePartId: `engine-${shapeIndex}`,
  partId,
  ...over,
})

/** The writes made to each part, by id. */
const writes = () =>
  mocks.update.mock.calls.map(([, { id }, values]) => [id as string, values as unknown])

const STOCK = { stockProfileId: 'cylinder', machiningStock: { mode: 'automaticFlatBar' } }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.assembly.mockReturnValue({
    id: 'assembly-1',
    name: 'frame.step',
    revisionId: 'rev-1',
    stage: 'setup',
  })
  mocks.unsendForChange.mockResolvedValue(true)
  mocks.shapeStock.mockResolvedValue(STOCK)
  let made = 0
  mocks.insertShapeParts.mockImplementation(
    async (
      _m: unknown,
      _base: unknown,
      shapes: Array<Record<string, unknown>>,
      _stock: unknown,
      after: number,
    ) => {
      const rows = shapes.map((each) => {
        made += 1
        return part(`made-${made}`, each.shapeIndex as number, {
          pipeline: 'sending',
          position: after + 1,
        })
      })
      // Read back with the rest under the hold.
      mocks.parts.mockResolvedValue([...((await mocks.parts()) as Array<Row>), ...rows])
      return rows
    },
  )
  mocks.findWorkspacePart.mockImplementation(async (_workspace: string, id: string) => ({ id }))
})

// No send a test left behind its answer runs on into the next.
afterEach(sendsSettled)

/** Three shapes: the upload's row unmarked, nothing else made. */
const threeBodies = () => {
  mocks.parts.mockResolvedValue([part('upload', 0, { unmarked: true })])
  mocks.shapes.mockResolvedValue([shape(0, 'upload'), shape(1, null), shape(2, null)])
}

describe('markShapes', () => {
  it('makes a shape with no part its part, with the upload’s inputs, linked and sent its first run', async () => {
    threeBodies()

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 2, false)).toBe(true)

    // The upload's stock for another body, read before the hold, as `makeParts` reads it.
    expect(mocks.shapeStock).toHaveBeenCalledWith(
      'workspace-1',
      expect.objectContaining({ id: 'upload' }),
    )
    expect(mocks.insertShapeParts).toHaveBeenCalledExactlyOnceWith(
      manager,
      expect.objectContaining({ id: 'upload', materialId: 'steel' }),
      [
        {
          // Its body's default name, numbered by its place in the file.
          name: 'Body 3',
          enginePartId: 'engine-2',
          bodyIndex: 2,
          shapeIndex: 2,
          shapeCount: 1,
          shapeId: 'shape-2',
          hold: expect.any(String),
        },
      ],
      STOCK,
      // After the part of the shape before it: the upload's, at 0.
      0,
    )
    expect(mocks.linkShapes).toHaveBeenCalledWith(manager, [
      { shapeId: 'shape-2', partId: 'made-1' },
    ])
    expect(mocks.withdraw).toHaveBeenCalledWith(manager, 'assembly-1')
    // Its first run from the hold it was made under, behind the answer; nothing else asked.
    await sendsSettled()
    const [hold] = mocks.insertShapeParts.mock.calls[0]![2].map(
      (each: { hold: string }) => each.hold,
    )
    expect(mocks.startFirstRun).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      'tp_key',
      expect.objectContaining({ id: 'made-1' }),
      'engine-2',
      hold,
      [],
    )
    expect(mocks.runForPart).not.toHaveBeenCalled()
  })

  it('answers once the marks are committed, the first runs sent behind it', async () => {
    threeBodies()
    // A first run that never finishes: Toolpath slowing the key down, say.
    const finish: Array<() => void> = []
    mocks.startFirstRun.mockImplementation(
      () => new Promise<void>((resolve) => finish.push(resolve)),
    )
    mocks.runForPart.mockResolvedValue(undefined)

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)).toBe(true)

    // Answered with the marks written and the first run on its way, not finished.
    expect(mocks.insertShapeParts).toHaveBeenCalledTimes(2)
    expect(mocks.startFirstRun).toHaveBeenCalled()
    expect(mocks.runForPart).not.toHaveBeenCalled()
    finish.forEach((resolve) => resolve())
    await sendsSettled()
    expect(mocks.runForPart).toHaveBeenCalledOnce()
  })

  it('logs a send behind the answer that throws, rather than leaving it unhandled', async () => {
    threeBodies()
    const logged = vi.spyOn(log, 'error').mockImplementation(() => undefined)
    mocks.startFirstRun.mockRejectedValue(new Error('boom'))

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 2, false)).toBe(true)
    await sendsSettled()

    expect(logged).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ assemblyId: 'assembly-1', errorName: 'Error' }),
    )
    logged.mockRestore()
  })

  it('sizes a part made by its shape’s display mesh where that has landed, so a part cut from it stays priced', async () => {
    threeBodies()
    const box = { length: 100, width: 50, height: 20 }
    mocks.shapes.mockResolvedValue([
      shape(0, 'upload'),
      shape(1, null, { meshBounds: box }),
      shape(2, null, { meshBounds: null }),
    ])

    await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)

    expect(mocks.fillPartSize).toHaveBeenCalledExactlyOnceWith(manager, 'made-1', box)
  })

  it('places a part made in shape order: before the first part of a later shape', async () => {
    // The upload's row deleted since: shape 0 made again goes before the bolt, not after it.
    mocks.parts.mockResolvedValue([
      part('bolt', 1, { position: 3 }),
      part('pin', 2, { position: 4 }),
    ])
    mocks.shapes.mockResolvedValue([shape(0, null), shape(1, 'bolt'), shape(2, 'pin')])

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 0, false)).toBe(true)

    expect(mocks.insertShapeParts).toHaveBeenCalledExactlyOnceWith(
      manager,
      expect.objectContaining({ id: 'bolt' }),
      [expect.objectContaining({ shapeIndex: 0 })],
      STOCK,
      2,
    )
  })

  it('sends the first runs of the parts it makes a few at once', async () => {
    mocks.parts.mockResolvedValue([part('upload', 0)])
    mocks.shapes.mockResolvedValue(
      Array.from({ length: 7 }, (_, index) => shape(index, index === 0 ? 'upload' : null)),
    )
    let running = 0
    let most = 0
    mocks.startFirstRun.mockImplementation(async () => {
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 1))
      running -= 1
    })

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)).toBe(true)
    await sendsSettled()

    expect(mocks.startFirstRun).toHaveBeenCalledTimes(6)
    expect(most).toBe(4)
  })

  it('names a part as its shape among the assembly’s: a name of its own kept, else its place', async () => {
    threeBodies()
    mocks.shapes.mockResolvedValue([
      shape(0, 'upload'),
      shape(1, null, { name: 'Bracket' }),
      shape(2, null, { name: null }),
    ])

    await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)

    // Never the assembly's name: the file has more shapes than one.
    expect(mocks.insertShapeParts.mock.calls.map(([, , made]) => made)).toEqual([
      [expect.objectContaining({ name: 'Bracket' })],
      [expect.objectContaining({ name: 'Body 3' })],
    ])
  })

  it('clears the flag of a part unmarked, asking for the run its inputs need', async () => {
    threeBodies()

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 0, false)).toBe(true)

    expect(writes()).toEqual([['upload', { unmarked: false }]])
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    expect(mocks.withdraw).toHaveBeenCalledWith(manager, 'assembly-1')
    await sendsSettled()
    // Counted again from 0: a part added, asked for its run as a count edit asks.
    expect(mocks.runForPart).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      'tp_key',
      expect.objectContaining({ id: 'upload' }),
    )
    expect(mocks.startFirstRun).not.toHaveBeenCalled()
  })

  it('marks every shape at once, each made sent in turn, the rest waiting behind it', async () => {
    threeBodies()

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)).toBe(true)

    expect(writes()).toContainEqual(['upload', { unmarked: false }])
    expect(
      mocks.insertShapeParts.mock.calls.map(([, , [made], , after]) => [made?.shapeIndex, after]),
    ).toEqual([
      [1, 0],
      // After shape 1's part, made just before it.
      [2, 1],
    ])
    const holds = mocks.insertShapeParts.mock.calls.map(([, , [made]]) => made?.hold)
    await sendsSettled()
    expect(
      mocks.startFirstRun.mock.calls.map(([, , made, , hold, waiting]) => [made.id, hold, waiting]),
    ).toEqual([
      ['made-1', holds[0], [holds[1]]],
      ['made-2', holds[1], []],
    ])
    expect(mocks.runForPart.mock.calls.map(([, , each]) => each.id)).toEqual(['upload'])
  })

  it('takes a stock body’s copies back as the part cut from it is marked', async () => {
    // The two-body rule's part, unmarked since, its stock the blank: the blank's copy free.
    mocks.parts.mockResolvedValue([
      part('blank', 0, { unmarked: true }),
      part('machined', 1, {
        unmarked: true,
        machiningStock: { mode: 'body' as const, bodyIndex: 0, shapeIndex: 0 },
      }),
    ])
    mocks.shapes.mockResolvedValue([shape(0, 'blank'), shape(1, 'machined')])

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 1, false)).toBe(true)

    expect(writes()).toEqual([
      ['machined', { unmarked: false }],
      ['blank', { stockBodiesTaken: 1 }],
    ])
  })

  it('leaves a shape marked already, asking nothing', async () => {
    mocks.parts.mockResolvedValue([part('upload', 0)])
    mocks.shapes.mockResolvedValue([shape(0, 'upload')])
    mocks.unsendForChange.mockResolvedValue('would_unsend')

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 0, false)).toBe(true)
    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)).toBe(true)

    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.withdraw).not.toHaveBeenCalled()
  })

  it('refuses a shape the file has not, or Toolpath made no part of; passes the latter over with all', async () => {
    threeBodies()
    mocks.shapes.mockResolvedValue([
      shape(0, 'upload'),
      shape(1, null, { enginePartId: null }),
      shape(2, null),
    ])

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 7, false)).toBe(NO_SUCH_BODY)
    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 1, false)).toBe(
      NOT_MADE_AT_TOOLPATH,
    )
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)).toBe(true)
    expect(mocks.insertShapeParts.mock.calls.map(([, , [made]]) => made?.shapeIndex)).toEqual([2])
  })

  it('asks first on a sent revision, and marks once told to unsend', async () => {
    threeBodies()
    mocks.unsendForChange.mockImplementation(async (_m: unknown, _r: string, unsend: boolean) =>
      unsend ? true : 'would_unsend',
    )

    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 0, false)).toBe('would_unsend')
    expect(mocks.update).not.toHaveBeenCalled()
    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 0, true)).toBe(true)
    expect(writes()).toEqual([['upload', { unmarked: false }]])
  })

  it('is refused outside Plan Part, and on a closed revision, changing nothing', async () => {
    threeBodies()
    for (const stage of ['review', 'estimate', 'quote']) {
      mocks.assembly.mockReturnValue({ id: 'assembly-1', revisionId: 'rev-1', stage })
      expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)).toBe(
        'not_in_plan',
      )
    }
    mocks.assembly.mockReturnValue('locked')
    expect(await markShapes('workspace-1', 'tp_key', 'assembly-1', 'all', false)).toBe('locked')
    await sendsSettled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.insertShapeParts).not.toHaveBeenCalled()
    expect(mocks.startFirstRun).not.toHaveBeenCalled()
  })
})

describe('unmarkShape', () => {
  it('flags the shape’s part, keeping it, and takes the approval back', async () => {
    mocks.parts.mockResolvedValue([part('bracket', 0), part('bolt', 1)])
    mocks.shapes.mockResolvedValue([shape(0, 'bracket'), shape(1, 'bolt')])

    expect(await unmarkShape('workspace-1', 'tp_key', 'assembly-1', 1, false)).toBe(true)

    expect(writes()).toEqual([['bolt', { unmarked: true }]])
    expect(mocks.withdraw).toHaveBeenCalledWith(manager, 'assembly-1')
    await sendsSettled()
    expect(mocks.runForPart).not.toHaveBeenCalled()
  })

  it('unmarks the last part marked: the assembly may have none quoted', async () => {
    mocks.parts.mockResolvedValue([part('bracket', 0)])
    mocks.shapes.mockResolvedValue([shape(0, 'bracket')])

    expect(await unmarkShape('workspace-1', 'tp_key', 'assembly-1', 0, false)).toBe(true)
    expect(writes()).toEqual([['bracket', { unmarked: true }]])
  })

  it('frees the copies of the body its part was cut from, asking that part for its run', async () => {
    mocks.parts.mockResolvedValue([
      part('blank', 0, { stockBodiesTaken: 1 }),
      part('machined', 1, {
        machiningStock: { mode: 'body' as const, bodyIndex: 0, shapeIndex: 0 },
      }),
    ])
    mocks.shapes.mockResolvedValue([shape(0, 'blank'), shape(1, 'machined')])

    expect(await unmarkShape('workspace-1', 'tp_key', 'assembly-1', 1, false)).toBe(true)

    // Its stock body kept, for when it is marked again.
    expect(writes()).toEqual([
      ['machined', { unmarked: true }],
      ['blank', { stockBodiesTaken: 0 }],
    ])
    await sendsSettled()
    expect(mocks.runForPart).toHaveBeenCalledExactlyOnceWith(
      'workspace-1',
      'tp_key',
      expect.objectContaining({ id: 'blank' }),
    )
  })

  it('leaves a shape with no part, or one unmarked already, as it is', async () => {
    threeBodies()
    mocks.unsendForChange.mockResolvedValue('would_unsend')

    expect(await unmarkShape('workspace-1', 'tp_key', 'assembly-1', 0, false)).toBe(true)
    expect(await unmarkShape('workspace-1', 'tp_key', 'assembly-1', 1, false)).toBe(true)
    expect(await unmarkShape('workspace-1', 'tp_key', 'assembly-1', 9, false)).toBe(NO_SUCH_BODY)
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.withdraw).not.toHaveBeenCalled()
  })

  it('asks first on a sent revision, as a delete does', async () => {
    mocks.parts.mockResolvedValue([part('bracket', 0), part('bolt', 1)])
    mocks.shapes.mockResolvedValue([shape(0, 'bracket'), shape(1, 'bolt')])
    mocks.unsendForChange.mockResolvedValue('would_unsend')

    expect(await unmarkShape('workspace-1', 'tp_key', 'assembly-1', 1, false)).toBe('would_unsend')
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('is refused outside Plan Part', async () => {
    mocks.parts.mockResolvedValue([part('bracket', 0)])
    mocks.shapes.mockResolvedValue([shape(0, 'bracket')])
    mocks.assembly.mockReturnValue({ id: 'assembly-1', revisionId: 'rev-1', stage: 'estimate' })

    expect(await unmarkShape('workspace-1', 'tp_key', 'assembly-1', 0, false)).toBe('not_in_plan')
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
