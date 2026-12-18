import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CUT_FROM_SHAPE,
  partlessShapes,
  sizeNeeded,
  sizeWanted,
  stockBodyParts,
  awaitsStockSize,
  stockBodySizeOf,
  stockShapeOf,
  stockSizePending,
  stockSizeRefusal,
} from './stock-body-size'

const { find, shapeFind } = vi.hoisted(() => ({
  find: vi.fn(async () => []),
  shapeFind: vi.fn(async (): Promise<Array<unknown>> => []),
}))
vi.mock('../data/entities/part', () => ({ Part: { find } }))
vi.mock('../data/entities/assembly-shape', () => ({
  AssemblyShape: Object.assign(class AssemblyShape {}, { find: shapeFind }),
}))

/** A part of assembly `assemblyId` of shape `shapeIndex`, measured as given (mm, as stored). */
const shaped = (assemblyId: string, shapeIndex: number, size: [string, string, string] | null) => ({
  assemblyId,
  shapeIndex,
  name: `${assemblyId} ${shapeIndex}`,
  length: size?.[0] ?? null,
  width: size?.[1] ?? null,
  height: size?.[2] ?? null,
})
const PARTS = [
  shaped('frame', 0, ['10', '10', '10']),
  shaped('frame', 1, ['120', '40', '25.5']),
  shaped('frame', 2, null),
  // Another assembly's part of the same shape number: never read for this one's.
  shaped('other', 1, ['1', '1', '1']),
]
/** A body of the file as stock, of the shape given. */
const body = (bodyIndex: number, shapeIndex: number | null = null) =>
  ({ mode: 'body', bodyIndex, shapeIndex }) as const
const cut = (stockBodyIndex: number | null, stockBodyShapeIndex: number | null) => ({
  assemblyId: 'frame',
  machiningStock: stockBodyIndex === null ? null : body(stockBodyIndex, stockBodyShapeIndex),
})

describe('stockBodySizeOf', () => {
  it('reads the size of the assembly’s part of the stock body’s shape', () => {
    expect(stockBodySizeOf(cut(7, 1), PARTS)).toEqual({ length: 120, width: 40, height: 25.5 })
  })

  it('is null for no stock body, or a shape part not measured yet or not there', () => {
    expect(stockBodySizeOf(cut(null, null), PARTS)).toBeNull()
    // A policy is no body: its part's own blank is what is priced.
    expect(
      stockBodySizeOf({ assemblyId: 'frame', machiningStock: { mode: 'automaticFlatBar' } }, PARTS),
    ).toBeNull()
    expect(stockBodySizeOf(cut(7, 2), PARTS)).toBeNull()
    expect(stockBodySizeOf(cut(7, 5), PARTS)).toBeNull()
  })
})

describe('stockShapeOf: the part a part’s material is priced from', () => {
  it('is the assembly’s part of the stock body’s shape, measured or not', () => {
    const withIds = PARTS.map((part) => ({ ...part, id: `${part.assemblyId}-${part.shapeIndex}` }))
    expect(stockShapeOf(cut(7, 1), withIds)?.id).toBe('frame-1')
    expect(stockShapeOf(cut(7, 2), withIds)?.id).toBe('frame-2')
  })

  it('is none for no stock body, or a shape with no part', () => {
    expect(stockShapeOf(cut(null, null), PARTS)).toBeUndefined()
    expect(stockShapeOf(cut(7, null), PARTS)).toBeUndefined()
    expect(stockShapeOf(cut(7, 5), PARTS)).toBeUndefined()
  })
})

describe('awaitsStockSize', () => {
  it('holds for a part cut from a body whose shape’s part has no size, until it lands', () => {
    expect(awaitsStockSize(cut(7, 2), PARTS)).toBe(true)
    expect(awaitsStockSize(cut(7, 5), PARTS)).toBe(true)
    expect(awaitsStockSize(cut(7, 1), PARTS)).toBe(false)
    expect(awaitsStockSize(cut(null, null), PARTS)).toBe(false)
  })
})

describe('stockSizePending: a part not priced until its stock body’s size lands', () => {
  const bracket = (stockBodyIndex: number | null, stockBodyShapeIndex: number | null) => ({
    ...cut(stockBodyIndex, stockBodyShapeIndex),
    name: 'Bracket',
  })

  it('names the part it waits on where that part has no size yet', () => {
    expect(stockSizePending(bracket(7, 2), PARTS)).toBe(
      'Bracket is cut from a body of frame 2, which has no size yet, so its material can’t be priced. Wait for frame 2 to be measured (its mesh may still be being read), or Try again on it.',
    )
    // Its shape's part not found: still not priced, said without a name.
    expect(stockSizePending(bracket(7, 5), PARTS)).toMatch(
      /^Bracket is cut from a body of the part/,
    )
  })

  it('is nothing for a part priced from its policy, or with its stock body’s size', () => {
    expect(stockSizePending(bracket(null, null), PARTS)).toBeNull()
    expect(stockSizePending(bracket(7, 1), PARTS)).toBeNull()
  })

  it('refuses for the first part made that waits, never for a part counted 0', () => {
    const counted = { shapeCount: 1, stockBodiesTaken: 0, countOverride: null, unmarked: false }
    const waiting = { ...bracket(7, 2), ...counted }
    expect(stockSizeRefusal([{ ...waiting, countOverride: 0 }], PARTS)).toBeNull()
    expect(stockSizeRefusal([{ ...bracket(7, 1), ...counted }, waiting], PARTS)).toEqual({
      error: 'stock_size_pending',
      message: stockSizePending(waiting, PARTS),
    })
  })
})

describe('sizeNeeded: a part counted 0 measured for another', () => {
  /** The shape-2 part of `frame`, counted 0, unmeasured unless given a size. */
  const source = (over: Record<string, unknown> = {}) => ({
    ...shaped('frame', 2, null),
    shapeCount: 1,
    stockBodiesTaken: 1,
    countOverride: null,
    unmarked: false,
    ...over,
  })
  const cutFrom = (countOverride: number | null) => ({
    shapeCount: 1,
    stockBodiesTaken: 0,
    countOverride,
    unmarked: false,
  })
  /** A manager finding `rows` cut from the shape, whose display mesh stands at `meshStatus`. */
  const managerFinding = (rows: Array<unknown>, meshStatus?: string | null) => {
    /** Each condition the parts cut from the shape were read under, with its parameters. */
    const where: Array<[string, unknown]> = []
    const builder = {
      where: (sql: string, params: unknown) => (where.push([sql, params]), builder),
      andWhere: (sql: string, params: unknown) => (where.push([sql, params]), builder),
      getMany: async () => rows,
    }
    return {
      where,
      find: vi.fn(async () => rows),
      createQueryBuilder: vi.fn(() => builder),
      findOne: vi.fn(async () =>
        meshStatus === undefined ? null : { enginePartId: 'engine-2', meshStatus },
      ),
    }
  }

  it('is needed where a part made is cut from a body of its shape, read through the manager', async () => {
    const manager = managerFinding([cutFrom(null)])
    expect(await sizeNeeded(manager as never, source())).toBe(true)
    expect(manager.where).toEqual([
      ['part."assemblyId" = :assemblyId', { assemblyId: 'frame' }],
      [CUT_FROM_SHAPE, { shapeIndex: 2 }],
    ])
  })

  it('finds the parts cut from a body of the shape as `IDX_parts_stock_body_shape` indexes them', () => {
    expect(CUT_FROM_SHAPE).toBe(
      `part."machiningStock"->>'mode' = 'body' AND (part."machiningStock"->>'shapeIndex')::integer = :shapeIndex`,
    )
  })

  it('is not where only parts counted 0 are cut from it', async () => {
    expect(await sizeNeeded(managerFinding([cutFrom(0)]) as never, source())).toBe(false)
  })

  it('reads nothing for a part made, measured, or of no file', async () => {
    const manager = managerFinding([cutFrom(null)])
    for (const part of [
      source({ stockBodiesTaken: 0 }),
      source({ length: '1', width: '2', height: '3' }),
      source({ shapeIndex: null }),
    ]) {
      expect(await sizeNeeded(manager as never, part as never)).toBe(false)
    }
    expect(manager.createQueryBuilder).not.toHaveBeenCalled()
  })

  it('is not where its shape’s display mesh is being read or read: that sizes it, free', async () => {
    for (const meshStatus of ['pending', 'ready']) {
      const manager = managerFinding([cutFrom(null)], meshStatus)
      expect(await sizeNeeded(manager as never, source())).toBe(false)
      // Still wanted: the mesh is what gives it.
      expect(await sizeWanted(manager as never, source())).toBe(true)
      expect(manager.findOne.mock.calls[0]).toMatchObject([
        expect.anything(),
        { where: { assemblyId: 'frame', shapeIndex: 2 } },
      ])
    }
  })

  it('is, billed, where no mesh will size it: none, failed, or no shape stored', async () => {
    for (const meshStatus of ['none', 'failed', undefined]) {
      expect(await sizeNeeded(managerFinding([cutFrom(null)], meshStatus) as never, source())).toBe(
        true,
      )
    }
  })

  it('is not for a shape never asked, which is asked free (`sizingMesh`), unless it has no Toolpath part', async () => {
    const manager = managerFinding([cutFrom(null)], null)
    expect(await sizeNeeded(manager as never, source())).toBe(false)
    manager.findOne.mockResolvedValue({ enginePartId: null, meshStatus: null } as never)
    expect(await sizeNeeded(manager as never, source())).toBe(true)
  })
})

describe('stockBodyParts', () => {
  beforeEach(() => {
    find.mockClear()
    shapeFind.mockClear()
  })

  it('reads through the caller’s manager where given', async () => {
    const manager = {
      find: vi.fn(async (entity: { name: string }) =>
        entity.name === 'AssemblyShape' ? [] : PARTS,
      ),
    }
    expect(
      await stockBodyParts([{ assemblyId: 'frame', machiningStock: body(3) }], manager as never),
    ).toEqual(PARTS)
    // Its parts, then its shapes with none.
    expect(manager.find).toHaveBeenCalledTimes(2)
    expect(find).not.toHaveBeenCalled()
    expect(shapeFind).not.toHaveBeenCalled()
  })

  it('reads a shape with no part as its display mesh sizes it: what a body never marked is priced from', async () => {
    const assembly = { id: 'frame', name: 'frame' }
    shapeFind.mockResolvedValueOnce([
      {
        assemblyId: 'frame',
        shapeIndex: 5,
        name: 'Blank',
        partId: null,
        meshBounds: { length: 10, width: 20.5, height: 30 },
        meshStatus: 'ready',
        assembly,
      },
      {
        assemblyId: 'frame',
        shapeIndex: 6,
        name: null,
        partId: null,
        meshBounds: null,
        meshStatus: 'pending',
        assembly,
      },
      // A shape with a part: not read as one, but named over with the rest.
      {
        assemblyId: 'frame',
        shapeIndex: 0,
        name: 'Bracket',
        partId: 'bracket',
        meshBounds: null,
        meshStatus: 'ready',
        assembly,
      },
    ])
    const shapes = await stockBodyParts([{ assemblyId: 'frame', machiningStock: body(3) }])
    expect(shapeFind.mock.calls[0]).toMatchObject([
      { where: { assemblyId: { _value: ['frame'] } }, relations: { assembly: true } },
    ])
    expect(shapes).toEqual([
      {
        assemblyId: 'frame',
        shapeIndex: 5,
        name: 'Blank',
        length: '10.000',
        width: '20.500',
        height: '30.000',
        meshStatus: 'ready',
      },
      {
        assemblyId: 'frame',
        shapeIndex: 6,
        // Nameless in a file of more shapes than one: its place.
        name: 'Body 7',
        length: null,
        width: null,
        height: null,
        meshStatus: 'pending',
      },
    ])
    const cut = (shapeIndex: number) => ({
      assemblyId: 'frame',
      machiningStock: body(9, shapeIndex),
      name: 'Bracket',
    })
    // Priced from the mesh's box; waiting where its mesh has not landed.
    expect(stockBodySizeOf(cut(5), shapes)).toEqual({ length: 10, width: 20.5, height: 30 })
    expect(stockSizePending(cut(5), shapes)).toBeNull()
    expect(stockSizePending(cut(6), shapes)).toMatch(/^Bracket is cut from a body of Body 7,/)
  })

  it('says to wait for a shape with no part while its mesh is to come, and to mark it where none will', () => {
    const blank = (meshStatus: 'pending' | 'none' | 'failed' | null) => ({
      ...shaped('frame', 5, null),
      name: 'Blank',
      meshStatus,
    })
    const cut = { assemblyId: 'frame', machiningStock: body(9, 5), name: 'Bracket' }
    const pending =
      'Bracket is cut from a body of Blank, which has no size yet, so its material can’t be priced.'
    for (const status of ['pending', null] as const) {
      expect(stockSizePending(cut, [blank(status)])).toBe(
        `${pending} Wait for Blank to be measured: its mesh is being read.`,
      )
    }
    for (const status of ['none', 'failed'] as const) {
      expect(stockSizePending(cut, [blank(status)])).toBe(
        `${pending} Toolpath has no mesh for Blank. Mark it as a part to measure it, or choose another body as stock.`,
      )
    }
    // A part of the shape, measured or Try again on it, as before.
    expect(stockSizePending(cut, [{ ...shaped('frame', 5, null), name: 'Blank' }])).toBe(
      `${pending} Wait for Blank to be measured (its mesh may still be being read), or Try again on it.`,
    )
  })

  describe('a part whose stock shape’s part was deleted', () => {
    // The casting's part is deleted: no part of its shape is read, and its shape's row has none.
    const casting = (meshStatus: 'ready' | 'none', meshBounds: unknown) => ({
      assemblyId: 'frame',
      shapeIndex: 0,
      name: 'Casting',
      partId: null,
      meshBounds,
      meshStatus,
      assembly: { id: 'frame', name: 'frame' },
    })
    // The machined part's own shape, named over with the rest.
    const own = { ...casting('ready', null), shapeIndex: 1, name: 'Machined', partId: 'machined' }
    const machined = {
      assemblyId: 'frame',
      machiningStock: body(0, 0),
      name: 'Machined',
      shapeCount: 1,
      stockBodiesTaken: 0,
      countOverride: null,
      unmarked: false,
    }

    it('is priced from that shape’s display mesh’s box', async () => {
      shapeFind.mockResolvedValueOnce([
        casting('ready', { length: 60, width: 50, height: 40 }),
        own,
      ])
      const shapes = await stockBodyParts([machined])
      expect(stockBodySizeOf(machined, shapes)).toEqual({ length: 60, width: 50, height: 40 })
      expect(stockSizeRefusal([machined], shapes)).toBeNull()
    })

    it('is pending, its approval refused, where that shape has no mesh', async () => {
      shapeFind.mockResolvedValueOnce([casting('none', null), own])
      const shapes = await stockBodyParts([machined])
      expect(stockSizeRefusal([machined], shapes)).toEqual({
        error: 'stock_size_pending',
        message:
          'Machined is cut from a body of Casting, which has no size yet, so its material can’t be priced. Toolpath has no mesh for Casting. Mark it as a part to measure it, or choose another body as stock.',
      })
    })
  })

  it('reads no shapes for no assembly', async () => {
    expect(await partlessShapes([])).toEqual([])
    expect(shapeFind).not.toHaveBeenCalled()
  })

  it('reads every part of the assemblies with a stock body, and nothing where none has one', async () => {
    expect(await stockBodyParts([{ assemblyId: 'frame', machiningStock: null }])).toEqual([])
    expect(
      await stockBodyParts([{ assemblyId: 'frame', machiningStock: { mode: 'automaticFlatBar' } }]),
    ).toEqual([])
    expect(find).not.toHaveBeenCalled()
    await stockBodyParts([
      { assemblyId: 'frame', machiningStock: body(3) },
      { assemblyId: 'frame', machiningStock: body(4) },
      { assemblyId: 'plate', machiningStock: null },
    ])
    expect(find).toHaveBeenCalledOnce()
    expect(find.mock.calls[0]).toMatchObject([{ where: { assemblyId: { _value: ['frame'] } } }])
  })
})
