import type { EstimateStatePayload } from '../api'
import { materialFreeRegions, STOCK_LABELS, type PlanStock } from '@toolpath/quoting/inputs'
import type { StockSize } from '../estimate/adapter'

export type PartSummaryState =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  /** The part's estimate: its inputs, and its DFM flags. */
  | { state: 'ready'; payload: EstimateStatePayload }

/** The stock a part is planned from, as it was asked for. */
export interface StockInput {
  /** The automatic profile's name where it is known, the body it is cut from, else the kind of stock. */
  name: string
  /** The kind of stock: Flat Bar, Round Stock, Fixed Box, Fixed Cylinder, a body — or Automatic. */
  mode: string
  /** A fixed blank's own dimensions; null for automatic stock, which Toolpath sizes. */
  blank: { size: StockSize; shape: 'box' | 'cylinder' } | null
}

/**
 * The stock as the part's input — its policy: the profile or kind of automatic stock, or the fixed
 * blank's dimensions; or the body of its file it is cut from, by its name (`name`, as
 * `stockBodyLabel` gives it) — never the blank a run resolved it to, which is that run's result.
 */
export const stockInputOf = (policy: PlanStock | null, name: string | null): StockInput => {
  if (policy?.mode === 'body') {
    const cut = `Cut from ${name ?? 'a body'}`
    return { name: cut, mode: cut, blank: null }
  }
  const mode = policy ? STOCK_LABELS[policy.mode] : 'Automatic'
  if (policy?.mode === 'fixedBox') {
    const { x, y, z } = policy.dimensions
    return { name: mode, mode, blank: { size: { length: x, width: y, height: z }, shape: 'box' } }
  }
  if (policy?.mode === 'fixedCylinder') {
    const { diameter, length } = policy
    return {
      name: mode,
      mode,
      blank: {
        size: { length: diameter, width: diameter, height: length },
        shape: 'cylinder',
      },
    }
  }
  return { name: name ?? mode, mode, blank: null }
}

/**
 * The region space a report's indices are in (`preparationId`, Engine API 1.41), or a cached
 * baseline's, merged from its plan's `planSpec`; null where it serves none.
 */
export const preparationOf = (read: unknown): string | null =>
  typeof read === 'object' &&
  read !== null &&
  'preparationId' in read &&
  typeof read.preparationId === 'string'
    ? read.preparationId
    : null

/**
 * The faces the part's stock body leaves at shape (`materialFreeRegions`), while the timed run is
 * the plan shown (`jobId`), read against the report's faces only where the plan was prepared as
 * `report` was: another preparation's indices name other faces.
 */
export const materialFreeOf = (
  summary: PartSummaryState,
  planJobId: string | null,
  report: unknown,
): Array<number> =>
  summary.state === 'ready' &&
  planJobId !== null &&
  summary.payload.artifactRun?.jobId === planJobId
    ? materialFreeRegions(summary.payload.baseline?.stock, {
        plan: preparationOf(summary.payload.baseline),
        report: preparationOf(report),
      })
    : []
