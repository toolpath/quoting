import {
  axisAlong,
  type FixedStock,
  type ModelBox,
  type StockOption,
  stockPlacement,
} from '@toolpath/quoting/inputs'
import type { PlanDirection } from '@toolpath/plan'
import type { StockSize } from './adapter'

/**
 * A stock to preview on the part: the policy, the direction of the first setup it is placed from
 * (null where none is stated), and the direction the last calculation placed its stock along
 * (`placedAlong`), which stands in for a missing first setup — but for a fixed box, which is
 * placed only from a first setup.
 */
export interface StockPreview {
  policy: StockOption
  first: PlanDirection | null
  placed?: PlanDirection | null
}

const MODEL_Z: PlanDirection = { x: 0, y: 0, z: 1 }

export const NO_FIRST_SETUP_NOTE = 'The first setup sets which way the stock stands.'
export const TILTED_SETUP_NOTE = 'The stock isn’t previewed: the first setup faces off X, Y and Z.'

/** The direction a preview stands the stock along: the first setup's, else the last run's, else Z. */
const previewAlong = ({ policy, first, placed }: StockPreview): PlanDirection | null =>
  policy.mode === 'fixedBox' ? first : (first ?? placed ?? MODEL_Z)

/**
 * What the part details say of a previewed stock other than a fixed box (`fixedBoxCheck` speaks
 * for that): that with no setup to stand it along it stands along Z for now, or that one facing
 * off the axes leaves it unpreviewed. Null with nothing to say.
 */
export const stockPreviewNote = (preview: StockPreview | null): { note: string } | null => {
  if (!preview || preview.policy.mode === 'fixedBox') {
    return null
  }
  const along = preview.first ?? preview.placed ?? null
  return along === null
    ? { note: NO_FIRST_SETUP_NOTE }
    : axisAlong(along)
      ? null
      : { note: TILTED_SETUP_NOTE }
}

/** Starting fixed sizes enclose the measured part, rounded up to a quarter inch. */
export const initialFixedStock = (size: StockSize | null, mode: FixedStock['mode']): FixedStock => {
  const round = (mm: number) => Math.ceil(mm / 6.35) * 6.35
  const x = size?.length ?? 25.4
  const y = size?.width ?? 25.4
  const z = size?.height ?? 25.4
  return mode === 'fixedBox'
    ? { mode, dimensions: { x: round(x), y: round(y), z: round(z) }, position: 'modelCentered' }
    : { mode, diameter: round(Math.hypot(x, y)), length: round(z), position: 'modelCentered' }
}

/**
 * A stock previewed around the part's model box, placed as Toolpath will build it
 * (`stockPlacement`) along the direction `previewAlong` gives: a box's corners (`placedBox`) or a
 * cylinder's base, axis and size (`placedCylinder`), in model coordinates — or none along a
 * direction off the axes. The kernel's resolved figure replaces it after calculation.
 */
export const stockPreviewOptions = (preview: StockPreview, part: ModelBox) => {
  const placement = stockPlacement(preview.policy, previewAlong(preview), part)
  if (!placement) {
    return null
  }
  return 'box' in placement
    ? { shape: 'placedBox' as const, lower: placement.box.min, upper: placement.box.max }
    : { shape: 'placedCylinder' as const, ...placement.cylinder }
}
