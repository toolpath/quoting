/**
 * How a packing slip lays its lines out: a page for each shipment (the lines ordered at one number
 * of business days), or every line together on one slip. The shop picks it as it exports.
 */
export type PackingSlipLayout = 'shipments' | 'together'

const LAYOUTS: ReadonlyArray<PackingSlipLayout> = ['shipments', 'together']

/** What the shop picks a layout by, wherever it exports the slip. */
export const PACKING_SLIP_LAYOUT_NAMES: Record<PackingSlipLayout, string> = {
  shipments: 'By shipment',
  together: 'All together',
}

/** A request's layout: a page for each shipment where it names none; null for one not known. */
export const parsePackingSlipLayout = (value: unknown): PackingSlipLayout | null => {
  if (value === undefined) {
    return 'shipments'
  }
  return LAYOUTS.find((layout) => layout === value) ?? null
}
