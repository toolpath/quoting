import { isRecord } from '../quotes/offer/guards'
import { resolvedStock } from './stock'
import { frameBasis, placeInFrame, type Vec3 } from './frame'
import type { EstimateStatePayload } from '../api'
import { parseStock, placedAlong, stockEdited } from '@toolpath/quoting/inputs'
import type { StockPreview } from './stock-preview'

/**
 * Where the stock block sits on the part, as three numbers a viewer can place a box with.
 *
 * The Engine reports the block in the first setup's frame: two opposite corners, plus the frame
 * they are measured in. A renderer wants neither — it wants a box of some size, at some point, in
 * some orientation, in the part's own coordinates. This is that conversion, and it lives apart
 * from the viewer for the reason everything else in this folder does: it is arithmetic, testable
 * as arithmetic, and importing it must not drag three.js into the main bundle. The frame placement
 * itself is `./frame`.
 *
 * Millimetres throughout, because that is what the Engine reports and what the part mesh is drawn
 * in. The estimate and the picture both work in millimetres.
 */

export type { Vec3 } from './frame'

export interface StockBlock {
  /** Present for a cylinder; size holds diameter × diameter × length. */
  diameter?: number
  /** The block's extents along its own axes, mm. */
  size: Vec3
  /** The middle of the block, in part coordinates, mm. */
  centre: Vec3
  /**
   * The frame's axes in part coordinates: x, y and z as unit vectors.
   *
   * Handed over as a basis rather than as a rotation, because turning three axes into a
   * quaternion needs a matrix and a matrix means three.js. The viewer builds one; this stays
   * arithmetic.
   */
  basis: { x: Vec3; y: Vec3; z: Vec3 }
}

/**
 * The block a plan starts from, or null when the plan does not say.
 *
 * Null for a plan calculated before the Engine reported stock (API 1.13.0) and for a part with no
 * setup to square a block against — and for a block with no thickness, which is not a block and
 * would draw as a plane through the middle of the part.
 */
export const stockBlock = (estimate: { stock?: unknown }): StockBlock | null => {
  const stock = resolvedStock(estimate.stock)
  if (!stock) {
    return null
  }
  if (stock.shape === 'cylinder') {
    const { origin, axis, diameter, length } = stock
    const magnitude = Math.hypot(axis.x, axis.y, axis.z)
    if (!Number.isFinite(magnitude) || magnitude === 0) {
      return null
    }
    const z = { x: axis.x / magnitude, y: axis.y / magnitude, z: axis.z / magnitude }
    // Choose a perpendicular x axis; round stock has no preferred rotation about its axis.
    const reference = Math.abs(z.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 }
    const dot = reference.x * z.x + reference.y * z.y
    const x = { x: reference.x - dot * z.x, y: reference.y - dot * z.y, z: -dot * z.z }
    const xLength = Math.hypot(x.x, x.y, x.z)
    const frame = {
      location: origin,
      axis: z,
      refDirection: { x: x.x / xLength, y: x.y / xLength, z: x.z / xLength },
    }
    return {
      diameter,
      size: [diameter, diameter, length],
      centre: placeInFrame(frame, [0, 0, length / 2]),
      basis: frameBasis(frame),
    }
  }
  const { lower, upper, frame } = stock
  const size: Vec3 = [
    Math.abs(upper.x - lower.x),
    Math.abs(upper.y - lower.y),
    Math.abs(upper.z - lower.z),
  ]
  if (!size.every((length) => length > 0)) {
    return null
  }

  // The middle of the block in the frame, placed onto the part. The basis is the same frame's axes,
  // handed on so the viewer can orient the box.
  const centre = placeInFrame(frame, [
    (lower.x + upper.x) / 2,
    (lower.y + upper.y) / 2,
    (lower.z + upper.z) / 2,
  ])

  return { size, centre, basis: frameBasis(frame) }
}

/**
 * Initial stock is the ordinary no-action view, independent of table-row selection. A policy
 * previewed is placed from the first setup the calculation placed its stock along, where it did.
 * A part cut from a body of its file has no block to draw — no policy, and no blank a run resolved,
 * not even one an earlier run of another stock left: the body is its stock, drawn as the body.
 */
export const initialStockDisplay = (
  payload: EstimateStatePayload,
  actionSelected = false,
): { stock: StockBlock | null; stockPreview: StockPreview | null } => {
  const kept = payload.stock.policy
  if (actionSelected || kept?.mode === 'body') {
    return { stock: null, stockPreview: null }
  }
  const baseline = payload.baseline
  const resolved = baseline ? stockBlock(baseline) : null
  const saved = baseline?.stock
  const savedInput = parseStock(isRecord(saved) ? saved.input : undefined)
  const policy = kept ?? (typeof savedInput === 'string' ? null : savedInput)
  if (policy && (stockEdited(policy, payload.baseline) || !resolved)) {
    return { stock: null, stockPreview: { policy, first: placedAlong(baseline?.stock) } }
  }
  return { stock: resolved, stockPreview: null }
}
