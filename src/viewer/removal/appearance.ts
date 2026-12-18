/** Only experimental playback changes appearance; completed-cut Stock stays legacy. */
export const REMOVAL_SURFACE_STYLE = {
  color: 0x999999,
  emissive: 0x181818,
  opacity: 1,
  transparent: false,
  depthWrite: true,
}

/** Only the active action's remaining before-minus-after stock receives feature highlighting. */
export const removalCuttingSurfaceStyle = (highlightColor: number) => ({
  ...REMOVAL_SURFACE_STYLE,
  color: highlightColor,
  emissive: highlightColor,
  // Match the viewer's selected-region emissive mix; do not recolor the exact after-IPG.
  emissiveIntensity: 0.4,
})

/** Always reveal CAD if stock is hidden, unavailable, or removal is disabled. */
export const showFinishedCad = (
  enabled: boolean,
  stockShown: boolean,
  stockVisible: boolean,
): boolean => !enabled || !stockShown || !stockVisible
