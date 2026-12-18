/** Legacy Workpiece rendering with the finished CAD visible; no consumer restyling. */
export const STOCK_APPEARANCE = {
  renderStyle: 'legacy-workpiece',
} as const

/** What holds the part (the vise): a neutral translucent grey, apart from the stock's white. */
export const FIXTURE_APPEARANCE = {
  renderStyle: 'overlay',
  color: 0x71768d,
  opacity: 0.35,
  edgeColor: 0x3c4051,
  edgeOpacity: 0.65,
  flatShading: true,
} as const
