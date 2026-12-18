/**
 * The colour of each toolpath move kind — the cut, the leads into and out of it, and the links &
 * rapids. Shared so the 3D overlay in the viewer and the legend beside it cannot drift apart. CSS
 * hex strings: three.js takes one for a line material, and the legend swatch takes the same.
 */
export const TOOLPATH_COLORS = {
  cut: '#3b82f6',
  lead: '#22c55e',
  rapid: '#f59e0b',
} as const

/** The legend rows, in the order the mockup lists them. */
export const TOOLPATH_LEGEND: ReadonlyArray<{ key: keyof typeof TOOLPATH_COLORS; label: string }> =
  [
    { key: 'cut', label: 'Cutting' },
    { key: 'lead', label: 'Lead in / out' },
    { key: 'rapid', label: 'Links & rapids' },
  ]
