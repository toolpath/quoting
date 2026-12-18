import { describe, expect, it } from 'vitest'
import type { PartEstimateResponse } from './adapter'
import { stockBlock, initialStockDisplay } from './stock-block'
import type { EstimateStatePayload } from '../api'

const vec = (x: number, y: number, z: number) => ({ x, y, z })

const response = (stock: PartEstimateResponse['stock']): PartEstimateResponse => ({
  partId: 'p1',
  planId: 'plan-1',
  setups: [],
  ...(stock === undefined ? {} : { stock }),
})

/** The identity frame: the block is measured in part coordinates already. */
const SQUARE = {
  location: vec(0, 0, 0),
  axis: vec(0, 0, 1),
  refDirection: vec(1, 0, 0),
}

describe('initial stock display', () => {
  const payload = (stock: PartEstimateResponse['stock']): EstimateStatePayload =>
    ({
      baseline: response(stock),
      stock: { policy: null, profileId: null, version: 0 },
    }) as unknown as EstimateStatePayload
  it('shows resolved initial stock with no action selected, without requiring a material-row selection', () => {
    const result = initialStockDisplay(
      payload({ lower: vec(-20, -20, -20), upper: vec(20, 20, 20), frame: SQUARE }),
    )
    expect(result.stock?.size).toEqual([40, 40, 40])
    expect(result.stockPreview).toBeNull()
  })
  it('shows resolved cylinders as initial stock too', () => {
    expect(
      initialStockDisplay(
        payload({
          shape: 'cylinder',
          origin: vec(0, 0, 0),
          axis: vec(0, 0, 1),
          diameter: 50,
          length: 20,
        }),
      ).stock?.diameter,
    ).toBe(50)
  })
  it('draws no block for a part cut from a body: no preview, nor a blank an earlier run resolved', () => {
    const body = { mode: 'body' as const, bodyIndex: 1, shapeIndex: 0 }
    const cut = (stock: PartEstimateResponse['stock']) => ({
      ...payload(stock),
      stock: { policy: body, profileId: null, version: 2 },
    })
    const none = { stock: null, stockPreview: null }
    // Planned from the body: its envelope resolves to no box.
    expect(
      initialStockDisplay(
        cut({
          input: { mode: 'body', bodyIndex: 1 },
          resolved: { bodyIndex: 1, materialFreeRegions: [] },
        } as unknown as PartEstimateResponse['stock']),
      ),
    ).toEqual(none)
    // Not planned yet: the last run's box, of the stock before, is not this part's stock.
    expect(
      initialStockDisplay(cut({ lower: vec(0, 0, 0), upper: vec(10, 10, 10), frame: SQUARE })),
    ).toEqual(none)
    expect(initialStockDisplay(cut(null))).toEqual(none)
  })
  it('does not claim the initial blank is in-process stock for a selected action', () => {
    expect(
      initialStockDisplay(
        payload({ lower: vec(0, 0, 0), upper: vec(10, 10, 10), frame: SQUARE }),
        true,
      ),
    ).toEqual({ stock: null, stockPreview: null })
  })
  it('uses the saved policy preview while initial placement is unresolved or stock was edited', () => {
    const stock = {
      mode: 'fixedCylinder' as const,
      diameter: 50,
      length: 20,
      position: 'modelCentered' as const,
    }
    expect(
      initialStockDisplay({
        ...payload(null),
        stock: { policy: stock, profileId: null, version: 1 },
      }),
    ).toEqual({
      stock: null,
      stockPreview: { policy: stock, first: null },
    })
    expect(
      initialStockDisplay({
        ...payload({ lower: vec(0, 0, 0), upper: vec(10, 10, 10), frame: SQUARE }),
        stock: { policy: stock, profileId: null, version: 1 },
      }),
    ).toEqual({ stock: null, stockPreview: { policy: stock, first: null } })
  })

  it('previews an edited fixed box from the first setup the calculation placed its stock along', () => {
    const box = (z: number) => ({
      mode: 'fixedBox' as const,
      dimensions: { x: 30, y: 20, z },
      position: 'modelCentered' as const,
    })
    const side = { ...SQUARE, axis: vec(0, -1, 0) }
    const calculated = payload({
      input: { ...box(10), dimensions: { x: 30, y: 10, z: 20 } },
      resolved: { shape: 'box', lower: vec(0, 0, 0), upper: vec(30, 10, 20), frame: side },
    } as unknown as PartEstimateResponse['stock'])
    // The box as calculated: its resolved block, not a preview.
    expect(
      initialStockDisplay({
        ...calculated,
        stock: { policy: box(10), profileId: null, version: 1 },
      }).stockPreview,
    ).toBeNull()
    expect(
      initialStockDisplay({
        ...calculated,
        stock: { policy: box(12), profileId: null, version: 2 },
      }),
    ).toEqual({ stock: null, stockPreview: { policy: box(12), first: vec(0, -1, 0) } })
  })
})

describe('the block a plan starts from', () => {
  it('measures the corners and sits in the middle of them', () => {
    const block = stockBlock(
      response({ lower: vec(-10, -20, -5), upper: vec(30, 20, 15), frame: SQUARE }),
    )

    expect(block).toEqual({
      size: [40, 40, 20],
      centre: [10, 0, 5],
      basis: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
    })
  })

  it('places the block where its frame puts it, not where its corners read', () => {
    // A frame turned a quarter turn about z and moved along x: the block's own `(2, 0, 0)` centre
    // points along the frame's x, which is the part's y — so the centre lands at (100, 2, 0).
    const block = stockBlock(
      response({
        lower: vec(0, -1, -1),
        upper: vec(4, 1, 1),
        frame: { location: vec(100, 0, 0), axis: vec(0, 0, 1), refDirection: vec(0, 1, 0) },
      }),
    )

    expect(block?.centre).toEqual([100, 2, 0])
    expect(block?.size).toEqual([4, 2, 2])
  })

  it('completes the frame right-handed, the way the kernel reads one', () => {
    // y is `axis × refDirection`. With z up and x along the part's y, that is the part's −x.
    const block = stockBlock(
      response({
        lower: vec(0, 0, 0),
        upper: vec(1, 1, 1),
        frame: { location: vec(0, 0, 0), axis: vec(0, 0, 1), refDirection: vec(0, 1, 0) },
      }),
    )

    expect(block?.basis).toEqual({ x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] })
  })

  it('draws a box from the new envelope exactly like a cached box', () => {
    const box = {
      shape: 'box' as const,
      lower: vec(-10, -20, -5),
      upper: vec(30, 20, 15),
      frame: SQUARE,
    }
    expect(stockBlock(response({ input: { mode: 'automaticFlatBar' }, resolved: box }))).toEqual(
      stockBlock(response(box)),
    )
    expect(stockBlock(response({ input: { mode: 'automaticFlatBar' }, resolved: null }))).toBeNull()
  })

  it.each([vec(0, 0, 1), vec(1, 0, 0), vec(0, -1, 0)])(
    'places a cylinder along its axis %j',
    (axis) => {
      const block = stockBlock(
        response({
          input: { mode: 'automaticRoundStock' },
          resolved: { shape: 'cylinder', origin: vec(10, 20, 30), axis, diameter: 40, length: 100 },
        }),
      )
      expect(block?.diameter).toBe(40)
      expect(block?.size).toEqual([40, 40, 100])
      expect(block?.centre).toEqual([10 + axis.x * 50, 20 + axis.y * 50, 30 + axis.z * 50])
      expect(block?.basis.z).toEqual([axis.x, axis.y, axis.z])
    },
  )

  it('has no block to draw for a plan that reports none', () => {
    // Every plan calculated before the Engine reported stock, and every part with no setup to
    // square one against. The page draws the part alone, as it did before.
    expect(stockBlock(response(null))).toBeNull()
    expect(stockBlock(response(undefined))).toBeNull()
  })

  it('refuses a block with no thickness, which would draw as a plane through the part', () => {
    expect(
      stockBlock(response({ lower: vec(0, 0, 0), upper: vec(10, 10, 0), frame: SQUARE })),
    ).toBeNull()
  })
})
