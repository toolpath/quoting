/**
 * A tool library summed up for the Settings list: per column of tool types, the sizes each system's
 * tools come in — the shop's own bounds, or the defaults a blank one comes to, marked as such.
 */

import { DRILL_CHARTS } from './drill-sizes'
import {
  FAMILY_FIELDS,
  familySystems,
  fieldDefault,
  type ImplicitToolLibrarySettings,
  type ToolFamily,
  type ToolSystem,
} from './implicit-tool-libraries'
import { TAP_CHARTS } from './tap-sizes'
import { toInput } from './units'

/** One end of a range, as the list reads it. */
export interface Bound {
  /** `0.0313`, `#80`, `M6`, `12`. */
  value: string
  /** What follows it: `"`, ` mm`, or nothing for a chart size that names itself. */
  unit: string
  /** A blank field's default rather than the shop's own value. */
  isDefault: boolean
}

/** A system's sizes: a range, or one size (a face mill), or none known ("Auto"). */
export interface SystemSizes {
  system: ToolSystem
  min?: Bound | undefined
  max?: Bound | undefined
}

/** The list's columns: the endmill kinds are one, as in the editor. */
export const SUMMARY_COLUMNS: ReadonlyArray<{
  label: string
  families: ReadonlyArray<ToolFamily>
}> = [
  { label: 'Face mill', families: ['faceMill'] },
  { label: 'Endmills', families: ['flatEndmill', 'bullNose', 'ballEndmill'] },
  { label: 'Drills', families: ['drill'] },
  { label: 'Chamfer', families: ['chamfer'] },
  { label: 'Keyseat', families: ['keyseat'] },
  { label: 'Corner rounders', families: ['cornerRounding'] },
  { label: 'Taps', families: ['tap'] },
]

const SAME_SIZE_MM = 0.002

const length = (mm: number, system: ToolSystem): Pick<Bound, 'value' | 'unit'> =>
  system === 'inch'
    ? { value: String(toInput('length', mm, 'in')), unit: '"' }
    : { value: String(toInput('length', mm, 'mm')), unit: ' mm' }

/** A chart size where the value is one — `#80`, `F`, `1/4"`, `M6` — else the length. */
const sized = (
  mm: number,
  system: ToolSystem,
  chart: ReadonlyArray<{ size: string; diameter: number }> | undefined,
): Pick<Bound, 'value' | 'unit'> => {
  const named = chart?.find((entry) => Math.abs(entry.diameter - mm) < SAME_SIZE_MM)
  if (!named) {
    return length(mm, system)
  }
  // Fractions and metric numbers are sizes in a unit; wire gauges, letters and M-sizes say it all.
  return /^[\d./-]+$/.test(named.size)
    ? { value: named.size, unit: system === 'inch' ? '"' : ' mm' }
    : { value: named.size, unit: '' }
}

const bound = (
  family: ToolFamily,
  system: ToolSystem,
  settings: ImplicitToolLibrarySettings,
  key: string,
  end: 'first' | 'last',
): Bound | undefined => {
  const field = FAMILY_FIELDS[family].find((candidate) => candidate.key === key)
  if (!field) {
    return undefined
  }
  const chart = field.drillChart
    ? DRILL_CHARTS[system]
    : field.tapChart
      ? TAP_CHARTS[system]
      : undefined
  const stored = settings[family]?.[system]?.[key]
  if (typeof stored === 'number') {
    return { ...sized(stored, system, chart), isDefault: false }
  }
  const fallback = fieldDefault(field, system)
  if (fallback !== undefined) {
    return { ...sized(fallback, system, chart), isDefault: true }
  }
  // A tap bound left blank is the chart's own end.
  const edge = field.tapChart && chart ? chart[end === 'first' ? 0 : chart.length - 1] : undefined
  return edge ? { value: edge.size, unit: '', isDefault: true } : undefined
}

/** Two bounds as one, for several kinds read as one column: the smaller min, the larger max. */
const widest = (
  a: Bound | undefined,
  b: Bound | undefined,
  mmOf: (bound: Bound) => number,
  pick: 'min' | 'max',
): Bound | undefined => {
  if (!a || !b) {
    return a ?? b
  }
  const [x, y] = [mmOf(a), mmOf(b)]
  if (Math.abs(x - y) < SAME_SIZE_MM) {
    return { ...a, isDefault: a.isDefault && b.isDefault }
  }
  return (pick === 'min' ? x < y : x > y) ? a : b
}

/**
 * The sizes a column's tools come in, per system they are on in — empty when every family in it is
 * off. Several families (the endmill kinds) read as their widest range.
 */
export const columnSizes = (
  settings: ImplicitToolLibrarySettings,
  families: ReadonlyArray<ToolFamily>,
): Array<SystemSizes> => {
  const on = families.filter((family) => settings[family]?.enabled)
  const systems = (['inch', 'metric'] as const).filter((system) =>
    on.some((family) => familySystems(settings[family]).includes(system)),
  )
  return systems.map((system) => {
    const sizes = on
      .filter((family) => familySystems(settings[family]).includes(system))
      .map((family) =>
        family === 'faceMill'
          ? { min: bound(family, system, settings, 'diameter', 'first') }
          : {
              min: bound(family, system, settings, 'minDiameter', 'first'),
              max: bound(family, system, settings, 'maxDiameter', 'last'),
            },
      )
    // Only lengths are compared across kinds; the endmills, the one multi-kind column, have no chart.
    const mmOf = (b: Bound) => Number(b.value) * (system === 'inch' ? 25.4 : 1)
    return sizes.reduce<SystemSizes>(
      (all, next) => ({
        system,
        min: widest(all.min, next.min, mmOf, 'min'),
        max: widest(all.max, 'max' in next ? next.max : undefined, mmOf, 'max'),
      }),
      { system },
    )
  })
}
