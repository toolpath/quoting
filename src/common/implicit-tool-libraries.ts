/**
 * Implicit tool libraries: tools synthesized from settings, as the Engine takes them.
 *
 * An implicit tool library enables tool families — endmills, drills, taps, and so on — and gives each its own
 * settings for inch-sized tools and for metric ones, so one library can say "inch endmills, but
 * drills and taps in both systems". Every setting lives under a family, and each family lists its
 * own fields: the families share no settings type, because they will diverge (drills are where a
 * stocked-size list will go, taps their pitch ranges).
 *
 * The field lists drive both the server's validation and the form, so the two cannot disagree about
 * what a family holds. They must stay in step with `ImplicitToolLibrarySchema` in the Engine's
 * contracts (engine/tool-library), which is what the libraries are sent to; a test pins
 * the families and fields.
 *
 * Lengths are stored canonical, in millimetres, like every other length in the app.
 */

import type { Units } from '@toolpath/quoting/units'
import type { Quantity } from './units'

export const TOOL_FAMILIES = [
  'faceMill',
  'flatEndmill',
  'bullNose',
  'ballEndmill',
  'drill',
  'chamfer',
  'keyseat',
  'tap',
  'cornerRounding',
] as const

export type ToolFamily = (typeof TOOL_FAMILIES)[number]

export const FAMILY_LABELS: Record<ToolFamily, string> = {
  faceMill: 'Face mill',
  flatEndmill: 'Flat endmills',
  bullNose: 'Bull nose endmills',
  ballEndmill: 'Ball mills',
  drill: 'Drills',
  chamfer: 'Chamfer tools',
  keyseat: 'Keyseat cutters',
  tap: 'Taps',
  cornerRounding: 'Corner rounders',
}

/** The two systems a family's tools can be sized in. */
export const TOOL_SYSTEMS = ['inch', 'metric'] as const

export type ToolSystem = (typeof TOOL_SYSTEMS)[number]

/** Families a new library leaves off, and that no library is filled in with when it omits them. */
export const DEFAULT_OFF_FAMILIES: ReadonlyArray<ToolFamily> = ['cornerRounding']

/** What a field measures, which decides how it is shown, stepped, validated and converted. */
export type ToolQuantity = Extract<Quantity, 'length' | 'ratio' | 'angle' | 'count'>

export interface ToolField {
  key: string
  label: string
  quantity: ToolQuantity
  /**
   * Whether the Engine takes it. One it does not yet — tp-kernel has not grown the option — is
   * shown and kept, so a shop can state it now, and left out of what is sent until it can be used.
   */
  engine: boolean
  /** The kernel's own value, what a blank field comes to when this app has no default. Mm for lengths. */
  kernelDefault?: number | undefined
  /**
   * This app's own value per system, in place of the kernel's: shown as the placeholder when the
   * field is blank, and sent in its place (`engineSettings`). Mm for lengths.
   */
  defaults?: Record<ToolSystem, number> | undefined
  /**
   * Picked from the tap chart for its block's system rather than typed, so a bound is always a tap
   * that exists.
   */
  tapChart?: true
  /**
   * Picked from the drill chart — numbers, letters, fractions, metric sizes — rather than typed. A
   * guide, not a limit: a size saved off the chart still stands.
   */
  drillChart?: true
  /** Holds several values — a chamfer tool's tip angles, a bull nose's corner radii — not one. */
  list?: true
  /** One line on what it does: a tooltip beside the field's label, so no full stop. */
  help: string
}

/** What a field the Engine does not take yet says on its tooltip, under its help (`ToolField.engine`). */
export const NOT_PLANNED_YET = 'Saved; planning doesn’t use it yet'

const charted = (chart?: 'tap' | 'drill'): Pick<ToolField, 'tapChart' | 'drillChart'> =>
  chart === 'tap' ? { tapChart: true } : chart === 'drill' ? { drillChart: true } : {}

const diameters = (
  min?: number,
  max?: number,
  chart?: 'tap' | 'drill',
  minDefaults?: Record<ToolSystem, number>,
  maxDefaults?: Record<ToolSystem, number>,
): Array<ToolField> => [
  {
    key: 'minDiameter',
    label: 'Min diameter',
    quantity: 'length',
    engine: true,
    kernelDefault: min,
    defaults: minDefaults,
    ...charted(chart),
    help: 'The narrowest tool of this kind worth making',
  },
  {
    key: 'maxDiameter',
    label: 'Max diameter',
    quantity: 'length',
    engine: true,
    kernelDefault: max,
    defaults: maxDefaults,
    ...charted(chart),
    help: 'The widest tool of this kind worth making',
  },
]

const maxLengthOverDiameter = (kernelDefault: number, engine = true): ToolField => ({
  key: 'maxLengthOverDiameter',
  label: 'Max L/D',
  quantity: 'ratio',
  engine,
  kernelDefault,
  help: 'Max stickout over diameter; past this a tool is too whippy to hold',
})

const DIAMETER_INCREMENT: ToolField = {
  key: 'diameterIncrement',
  label: 'Diameter increment',
  quantity: 'length',
  engine: false,
  help: 'Diameters come in steps of this, rather than any size at all',
}

/** The corner radii a family's tools come in — a bull nose's, a corner rounder's — as a list. */
const CORNER_RADII = (help: string): ToolField => ({
  key: 'cornerRadii',
  label: 'Corner radii',
  quantity: 'length',
  list: true,
  engine: false,
  help,
})

/**
 * The smallest tools worth making when a shop says nothing: 1/32" for a milling tool, a #80 drill
 * (0.0135", the smallest on the Starrett chart) for a drill, and 1 mm for either in metric — rather
 * than the kernel's own 1/4" endmills, or drills and cutters down to a thousandth. Endmills stop at
 * 1/2" (12 mm) rather than the kernel's 1".
 */
const MILLING_MIN: Record<ToolSystem, number> = { inch: 0.794, metric: 1 }
const DRILL_MIN: Record<ToolSystem, number> = { inch: 0.343, metric: 1 }
const ENDMILL_MAX: Record<ToolSystem, number> = { inch: 12.7, metric: 12 }

/** How many flutes a family's tools may have — every family's, and not yet the kernel's to take. */
const FLUTES: Array<ToolField> = [
  {
    key: 'minFluteCount',
    label: 'Min flute count',
    quantity: 'count',
    engine: false,
    help: 'The fewest flutes a tool of this kind is made with',
  },
  {
    key: 'maxFluteCount',
    label: 'Max flute count',
    quantity: 'count',
    engine: false,
    help: 'The most flutes a tool of this kind is made with',
  },
]

/** Each family's own fields, in the order the form shows them; every family ends with its flutes. */
const OWN_FIELDS: Record<ToolFamily, ReadonlyArray<ToolField>> = {
  faceMill: [
    {
      key: 'diameter',
      label: 'Diameter',
      quantity: 'length',
      engine: true,
      help: 'The one face mill made',
    },
    {
      key: 'cornerRadius',
      label: 'Corner radius',
      quantity: 'length',
      engine: false,
      help: 'The radius on the face mill’s inserts',
    },
  ],
  flatEndmill: [
    ...diameters(6.35, 25.4, undefined, MILLING_MIN, ENDMILL_MAX),
    maxLengthOverDiameter(10),
    DIAMETER_INCREMENT,
  ],
  bullNose: [
    ...diameters(6.35, 25.4, undefined, MILLING_MIN, ENDMILL_MAX),
    maxLengthOverDiameter(10),
    DIAMETER_INCREMENT,
    CORNER_RADII('The corner radii the shop’s bull noses come in: 0.015, 0.03, 0.06…'),
  ],
  ballEndmill: [
    ...diameters(6.35, 25.4, undefined, MILLING_MIN, ENDMILL_MAX),
    maxLengthOverDiameter(10),
    DIAMETER_INCREMENT,
  ],
  drill: [
    ...diameters(0.0254, 50.8, 'drill', DRILL_MIN),
    maxLengthOverDiameter(20),
    DIAMETER_INCREMENT,
  ],
  chamfer: [
    ...diameters(0.0254, 50.8, undefined, MILLING_MIN),
    maxLengthOverDiameter(10),
    DIAMETER_INCREMENT,
    {
      key: 'tipAngles',
      label: 'Tip angles',
      quantity: 'angle',
      list: true,
      engine: false,
      help: 'The included angles the shop’s chamfer tools come in: 60, 90, 120…',
    },
  ],
  keyseat: [
    ...diameters(0.0254, 50.8, undefined, MILLING_MIN),
    {
      key: 'minThickness',
      label: 'Min thickness',
      quantity: 'length',
      engine: false,
      help: 'The thinnest cutter worth making',
    },
    {
      key: 'maxThickness',
      label: 'Max thickness',
      quantity: 'length',
      engine: false,
      help: 'The thickest cutter worth making',
    },
    {
      key: 'maxWidthOfCut',
      label: 'Max WOC',
      quantity: 'length',
      engine: false,
      help: 'Max width of cut: how deep into the wall a cutter may reach',
    },
    maxLengthOverDiameter(10),
  ],
  tap: diameters(undefined, undefined, 'tap'),
  cornerRounding: [
    ...diameters(0.0254, 50.8, undefined, MILLING_MIN),
    // Kept for the shop; the Engine takes no L/D for corner rounders yet, so it is not sent.
    maxLengthOverDiameter(10, false),
    DIAMETER_INCREMENT,
    CORNER_RADII('The radii the shop’s corner rounders cut: 0.015, 0.03, 0.06…'),
  ],
}

/** A family's own fields, then the flutes every family has. */
const withFlutes = (family: ToolFamily): ReadonlyArray<ToolField> => [
  ...OWN_FIELDS[family],
  ...FLUTES,
]

export const FAMILY_FIELDS: Record<ToolFamily, ReadonlyArray<ToolField>> = {
  faceMill: withFlutes('faceMill'),
  flatEndmill: withFlutes('flatEndmill'),
  bullNose: withFlutes('bullNose'),
  ballEndmill: withFlutes('ballEndmill'),
  drill: withFlutes('drill'),
  chamfer: withFlutes('chamfer'),
  keyseat: withFlutes('keyseat'),
  tap: withFlutes('tap'),
  cornerRounding: withFlutes('cornerRounding'),
}

/** What a blank field comes to in a system: this app's default, else the kernel's own. */
export const fieldDefault = (field: ToolField, system: ToolSystem): number | undefined =>
  field.defaults?.[system] ?? field.kernelDefault

/** Pairs of fields that bound a range, checked min ≤ max wherever a family has both. */
export const FIELD_RANGES: ReadonlyArray<readonly [string, string]> = [
  ['minDiameter', 'maxDiameter'],
  ['minThickness', 'maxThickness'],
  ['minFluteCount', 'maxFluteCount'],
]

/** One family's settings for one system: on or off, and values for any of its fields (mm). */
export type ToolSettings = { enabled: boolean } & {
  [field: string]: number | boolean | ReadonlyArray<number>
}

/** A family: on or off, and its settings per system (absent is off). */
export interface ToolFamilySettings {
  enabled: boolean
  inch?: ToolSettings
  metric?: ToolSettings
}

/** An implicit tool library's settings — every family it configures. Absent families are off. */
export type ImplicitToolLibrarySettings = Partial<Record<ToolFamily, ToolFamilySettings>>

/**
 * A library's own tool list per material family (ISO 513 class), for a shop that runs different
 * tools in aluminium than in steel. A family with none uses the library's shared settings.
 */
export type MaterialToolSettings = Partial<Record<string, ImplicitToolLibrarySettings>>

/** The tools a library plans a part in `family` with: that material's own list, else the shared one. */
export const settingsFor = (
  library: { settings: ImplicitToolLibrarySettings; materialSettings?: MaterialToolSettings },
  family: string | null,
): ImplicitToolLibrarySettings =>
  (family === null ? undefined : library.materialSettings?.[family]) ?? library.settings

/** The families a library enables, each with the systems it enables. */
export const enabledFamilies = (
  settings: ImplicitToolLibrarySettings,
): Array<{ family: ToolFamily; systems: Array<ToolSystem> }> =>
  TOOL_FAMILIES.flatMap((family) => {
    const config = settings[family]
    const systems = TOOL_SYSTEMS.filter((system) => config?.[system]?.enabled)
    return config?.enabled && systems.length > 0 ? [{ family, systems }] : []
  })

/**
 * The system a set of implicit tool libraries works in: metric when every tool they enable in one
 * system alone is metric, inch otherwise — inch being the kernel's own default. A family on in both
 * systems says nothing about which one a shop works in, so it is not counted: a metric shop's
 * drills, on in both (`familiesIn`), leave it metric. Sizes the families none of them supplies, and
 * opens a part's page in the units its tools come in.
 */
export const unitsOf = (libraries: ReadonlyArray<ImplicitToolLibrarySettings>): Units => {
  const systems = libraries.flatMap((settings) =>
    enabledFamilies(settings).flatMap((family) =>
      family.systems.length === 1 ? family.systems : [],
    ),
  )
  return systems.length > 0 && systems.every((system) => system === 'metric') ? 'mm' : 'in'
}

/**
 * These families switched on, each sized in `units`, at the kernel's own settings — save drills
 * and taps, which are on in both systems whatever `units` is.
 *
 * A hole is drilled only at a stocked size of the systems a library enables, so inch drills alone
 * leave a metric-drawn hole roughed with the nearest smaller inch drill and owed its finish. A part's
 * holes are drawn in whatever units its designer used, not the shop's, and both systems cost nothing:
 * each hole still gets one drill, the nearest stocked size of either, as long as the two blocks state
 * the same `maxLengthOverDiameter` — and here neither states one.
 */
export const familiesIn = (
  units: Units,
  families: ReadonlyArray<ToolFamily>,
): ImplicitToolLibrarySettings =>
  Object.fromEntries(
    families.map((family) => [
      family,
      family === 'drill' || family === 'tap'
        ? BOTH_SYSTEMS
        : { enabled: true, [units === 'mm' ? 'metric' : 'inch']: { enabled: true } },
    ]),
  )

/**
 * Drills and taps in both systems whatever the shop's own: a part's holes and threads are drawn in
 * whatever units its designer used, so a library drills and taps both unless the shop says otherwise.
 */
const BOTH_SYSTEMS: ToolFamilySettings = {
  enabled: true,
  inch: { enabled: true },
  metric: { enabled: true },
}

/**
 * What a new library starts as: every family on in `units`, drills and taps in both systems, save
 * the ones off by default.
 */
export const defaultLibrarySettings = (units: Units): ImplicitToolLibrarySettings => ({
  ...familiesIn(
    units,
    TOOL_FAMILIES.filter((family) => !DEFAULT_OFF_FAMILIES.includes(family)),
  ),
  ...Object.fromEntries(DEFAULT_OFF_FAMILIES.map((family) => [family, { enabled: false }])),
})

/**
 * This app's defaults for the fields a block leaves blank, to send in the kernel's place. One that
 * would sit past a bound the shop set — a default min above their max — is left to the kernel.
 */
const appDefaults = (
  family: ToolFamily,
  system: ToolSystem,
  block: ToolSettings,
): Record<string, number> =>
  Object.fromEntries(
    FAMILY_FIELDS[family].flatMap((field) => {
      const value = field.defaults?.[system]
      if (!field.engine || value === undefined || typeof block[field.key] === 'number') {
        return []
      }
      const outOfRange = FIELD_RANGES.some(([min, max]) => {
        const bound = block[field.key === min ? max : min]
        return (
          typeof bound === 'number' &&
          ((field.key === min && value > bound) || (field.key === max && value < bound))
        )
      })
      return outOfRange ? [] : [[field.key, value]]
    }),
  )

/**
 * A library's settings as the Engine takes them: each block's fields the Engine uses — a blank one
 * with this app's default, where it has one — and nothing it does not yet; the rest are kept for the
 * shop and sent once tp-kernel can use them.
 */
export const engineSettings = (
  settings: ImplicitToolLibrarySettings,
): ImplicitToolLibrarySettings =>
  Object.fromEntries(
    TOOL_FAMILIES.flatMap((family) => {
      const config = settings[family]
      if (!config) {
        return []
      }
      const keep = new Set([
        'enabled',
        ...FAMILY_FIELDS[family].filter((f) => f.engine).map((f) => f.key),
      ])
      const blocks = TOOL_SYSTEMS.flatMap((system) => {
        const block = config[system]
        return block
          ? [
              [
                system,
                {
                  ...appDefaults(family, system, block),
                  ...Object.fromEntries(Object.entries(block).filter(([key]) => keep.has(key))),
                },
              ],
            ]
          : []
      })
      return [[family, { enabled: config.enabled, ...Object.fromEntries(blocks) }]]
    }),
  )

/**
 * The systems a library's tools are sized in, as the form's one choice: inch, metric, or both for
 * every family it enables — and mixed when its families differ. Taps, in both by default, do not
 * count unless they are all it enables. A library that enables nothing reads as the systems its
 * families are set to, inch when they are set to none.
 */
export type LibrarySystems = 'inch' | 'metric' | 'both' | 'mixed'

/** The systems one family's settings enable. */
export const familySystems = (config: ToolFamilySettings | undefined): Array<ToolSystem> =>
  TOOL_SYSTEMS.filter((system) => config?.[system]?.enabled)

/** Systems as the form's choice: both, one, or (for none) inch. */
export const systemsChoice = (
  systems: ReadonlyArray<ToolSystem>,
): Exclude<LibrarySystems, 'mixed'> =>
  systems.length === 2 ? 'both' : systems[0] === 'metric' ? 'metric' : 'inch'

/** The systems a choice turns on. */
export const choiceSystems = (choice: Exclude<LibrarySystems, 'mixed'>): Array<ToolSystem> =>
  choice === 'both' ? ['inch', 'metric'] : [choice]

export const librarySystems = (settings: ImplicitToolLibrarySettings): LibrarySystems => {
  // Drills and taps come in both systems by default, so the library's own are read from its other
  // tools.
  const sized = TOOL_FAMILIES.filter((family) => family !== 'drill' && family !== 'tap')
  const on = sized.filter((family) => settings[family]?.enabled)
  const enabled = on.length > 0 ? on : TOOL_FAMILIES.filter((family) => settings[family]?.enabled)
  const choices = new Set(
    (enabled.length > 0 ? enabled : TOOL_FAMILIES).map((family) =>
      systemsChoice(familySystems(settings[family])),
    ),
  )
  return choices.size === 1 ? [...choices][0]! : 'mixed'
}

/** One family sized in `systems`, its values in every system kept for when it is switched back. */
export const withFamilySystems = (
  config: ToolFamilySettings,
  systems: ReadonlyArray<ToolSystem>,
): ToolFamilySettings => ({
  ...config,
  ...Object.fromEntries(
    TOOL_SYSTEMS.flatMap((system) => {
      const on = systems.includes(system)
      return on || config[system] ? [[system, { ...config[system], enabled: on }]] : []
    }),
  ),
})

/**
 * A family switched on or off. Switched on with no system of its own, it takes the library's — or
 * inch, where the library's families differ — since a family on in no system supplies nothing.
 */
export const withFamilyEnabled = (
  settings: ImplicitToolLibrarySettings,
  family: ToolFamily,
  enabled: boolean,
): ImplicitToolLibrarySettings => {
  const config = { ...(settings[family] ?? { enabled: false }), enabled }
  if (!enabled || familySystems(config).length > 0) {
    return { ...settings, [family]: config }
  }
  const library = librarySystems(settings)
  return {
    ...settings,
    [family]: withFamilySystems(config, choiceSystems(library === 'mixed' ? 'inch' : library)),
  }
}

const SYSTEMS_NAMES: Record<LibrarySystems, string | null> = {
  inch: 'Inch',
  metric: 'Metric',
  both: 'Inch + metric',
  mixed: null,
}

/**
 * The name a library is offered until someone types their own: its systems, then its families —
 * "Inch · endmills, drills, taps", or "Metric · all but keyseat cutters" once listing what it leaves
 * out is the shorter way to say it.
 */
export const suggestLibraryName = (settings: ImplicitToolLibrarySettings): string => {
  const on = enabledFamilies(settings).map(({ family }) => family)
  const off = TOOL_FAMILIES.filter((family) => !on.includes(family))
  const lower = (families: ReadonlyArray<ToolFamily>) =>
    families.map((family) => FAMILY_LABELS[family].toLowerCase()).join(', ')
  const tools =
    on.length === 0
      ? 'no tools'
      : off.length === 0
        ? 'every tool'
        : off.length < on.length && off.length <= 2
          ? `all but ${lower(off)}`
          : lower(on)
  const systems = SYSTEMS_NAMES[librarySystems(settings)]
  const name = systems ? `${systems} · ${tools}` : tools
  return name.charAt(0).toUpperCase() + name.slice(1)
}
