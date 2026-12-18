import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react'
import {
  Button,
  Combobox,
  IconButton,
  Input,
  Menu,
  Switch,
  Tabs,
  Toggle,
  Tooltip,
  cn,
} from '@toolpath/ui'
import { Fragment, useState, type FC, type ReactElement, type ReactNode } from 'react'
import type { ImplicitToolLibraryInput } from '../api'
import {
  FAMILY_FIELDS,
  FAMILY_LABELS,
  FIELD_RANGES,
  NOT_PLANNED_YET,
  choiceSystems,
  defaultLibrarySettings,
  familySystems,
  suggestLibraryName,
  systemsChoice,
  withFamilyEnabled,
  withFamilySystems,
  type ImplicitToolLibrarySettings,
  type LibrarySystems,
  type MaterialToolSettings,
  type ToolFamily,
  type ToolField,
  type ToolSystem,
} from '../common/implicit-tool-libraries'
import { MATERIAL_OPTIONS, materialClassInfo } from '../common/materials'
import { Chip } from '../common/chip'
import { DRILL_CHARTS } from '../common/drill-sizes'
import { TAP_CHARTS } from '../common/tap-sizes'
import {
  effectiveValue,
  fieldOf,
  isOn,
  listValue,
  sharedField,
  setFamilyValue,
  setSharedValue,
} from '../common/tool-values'
import { parseToolLength, type Units } from '@toolpath/quoting/units'
import { fromInput, stepFor, toInput } from '../common/units'

/** The units a system's values are shown and typed in: inch in inches, metric in mm. */
const UNITS: Record<ToolSystem, Units> = { inch: 'in', metric: 'mm' }

type SystemsChoice = Exclude<LibrarySystems, 'mixed'>

/** What a number field's suffix says it is measured in. */
const SUFFIXES: Record<ToolField['quantity'], (units: Units) => string> = {
  length: (units) => units,
  angle: () => '°',
  ratio: () => '×',
  count: () => '',
}

/**
 * A field's tooltip: its help, and under it, for one the Engine does not take yet, that planning
 * ignores it — the only place that is said.
 */
const fieldHelp = (field: ToolField): ReactElement | string =>
  field.engine ? (
    field.help
  ) : (
    <span className="block">
      <span className="block">{field.help}</span>
      <span className="block">{NOT_PLANNED_YET}</span>
    </span>
  )

/** A length as a field shows it: a decimal, to the places its system is typed at. */
/** A blank field's default, greyed so it reads apart from a value typed — in either theme. */
const DEFAULT_LOOK =
  '[&_input]:text-gray-600 dark:[&_input]:text-zinc-50 [&_input]:placeholder:text-gray-300 dark:[&_input]:placeholder:text-zinc-500'

const lengthText = (mm: number, units: Units): string => String(toInput('length', mm, units))

/** The fields with columns of their own; the rest wait in a row's expanded panel. */
const MAIN_KEYS = ['diameter', 'minDiameter', 'maxDiameter', 'maxLengthOverDiameter']

/** What a row calls a type's own field once it comes up — as short as a machinist says it. */
const SHORT_LABELS: Partial<Record<string, string>> = {
  minThickness: 'Thickness',
  maxWidthOfCut: 'Max WOC',
  cornerRadius: 'Corner R',
}

/** What the panel calls a type's own field, where its label alone is not the clearest. */
const PANEL_LABELS: Partial<Record<string, string>> = {
  'keyseat.maxWidthOfCut': 'Max width of cut',
}

/** A label mid-sentence: "Max L/D" as "max L/D", keeping what is capital for a reason. */
const lowerFirst = (label: string): string => label.charAt(0).toLowerCase() + label.slice(1)

/** Where `min` is above `max`, by whatever the two come to, for the pairs a set of fields bounds. */
const backwardPairs = (
  keys: ReadonlyArray<string>,
  at: (key: string) => number | undefined,
): Array<readonly [string, string]> =>
  FIELD_RANGES.filter(([min, max]) => {
    if (!keys.includes(min) || !keys.includes(max)) {
      return false
    }
    const low = at(min)
    const high = at(max)
    return low !== undefined && high !== undefined && low > high
  })

/**
 * The table's rows: the endmills as one — flat, bull nose and ball are sized alike, so a shop sets
 * them once and picks which kinds it runs — then every other type on its own.
 */
interface ToolRowSpec {
  id: string
  label: string
  families: readonly [ToolFamily, ...Array<ToolFamily>]
}

const single = (family: ToolFamily): ToolRowSpec => ({
  id: family,
  label: FAMILY_LABELS[family],
  families: [family],
})

// The face mill first, as the first tool into a part; then the endmills and the rest.
const ROWS: ReadonlyArray<ToolRowSpec> = [
  single('faceMill'),
  { id: 'endmills', label: 'Endmills', families: ['flatEndmill', 'bullNose', 'ballEndmill'] },
  ...(['drill', 'tap', 'chamfer', 'keyseat', 'cornerRounding'] as const).map(single),
]

/** The table's groups, as a machinist runs through their tools: what mills, then what makes holes. */
const GROUPS: ReadonlyArray<{ label: string; rows: ReadonlyArray<string> }> = [
  { label: 'Milling', rows: ['faceMill', 'endmills', 'chamfer', 'keyseat', 'cornerRounding'] },
  { label: 'Holemaking', rows: ['drill', 'tap'] },
]

/** What an endmill kind is called beside the others in its row. */
const KIND_LABELS: Partial<Record<ToolFamily, string>> = {
  flatEndmill: 'Flat',
  bullNose: 'Bull nose',
  ballEndmill: 'Ball',
}

/**
 * An implicit tool library as one table, a row per tool type — endmills together — each with its
 * units, diameter and L/D to type straight into, and a switch. Rows switched off stay listed, so no
 * type goes unseen. Above it: the name, and the materials it is for.
 *
 * A blank value is its default, which its placeholder shows. Lengths are stored in millimetres and
 * shown in each system's units — inch as fractions where they are.
 */
export const ImplicitToolLibraryFields: FC<{
  value: ImplicitToolLibraryInput
  disabled?: boolean
  onChange: (next: ImplicitToolLibraryInput) => void
}> = ({ value, disabled = false, onChange }) => {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const suggested = suggestLibraryName(value.settings)
  const materialSettings = value.materialSettings
  // One list for every material, or a list per material; per material while any has its own.
  const [perMaterial, setPerMaterial] = useState(Object.keys(materialSettings).length > 0)
  // Per-material lists put aside by switching to one list, restored by switching back.
  const [putAside, setPutAside] = useState<MaterialToolSettings>({})
  // The materials the library is for — every one, when it is for all.
  const scope = MATERIAL_OPTIONS.filter(
    (material) =>
      value.materialFamilies.length === 0 || value.materialFamilies.includes(material.code),
  )
  const [chosen, setChosen] = useState<string>(
    scope.find((material) => materialSettings[material.code])?.code ?? scope[0]?.code ?? '',
  )
  const active = scope.some((material) => material.code === chosen) ? chosen : scope[0]?.code
  // Materials with a list of their own the library is no longer for: the server drops those lists.
  const dropped = MATERIAL_OPTIONS.filter(
    (material) =>
      materialSettings[material.code] && !scope.some((each) => each.code === material.code),
  )
  const target = perMaterial ? active : undefined
  const current = target ? materialSettings[target] : value.settings

  const setSettings = (settings: ImplicitToolLibrarySettings) =>
    onChange({
      ...value,
      settings,
      // A name still the one offered follows the library as it changes; one typed stays put.
      name:
        value.name.trim() === '' || value.name === suggested
          ? suggestLibraryName(settings)
          : value.name,
    })

  // A row switched off moves down to its group's Disabled tool types section; switched on, back up.
  const isOff = (row: ToolRowSpec) =>
    !current || !row.families.some((family) => isOn(current, family))

  /** The list being edited: the shared one, or the chosen material's own. */
  const setCurrent = (settings: ImplicitToolLibrarySettings) =>
    target
      ? onChange({ ...value, materialSettings: { ...materialSettings, [target]: settings } })
      : setSettings(settings)

  const switchPerMaterial = (next: boolean) => {
    if (next) {
      onChange({ ...value, materialSettings: putAside })
    } else {
      setPutAside(materialSettings)
      onChange({ ...value, materialSettings: {} })
    }
    setPerMaterial(next)
  }

  const toggleExpanded = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (!next.delete(id)) {
        next.add(id)
      }
      return next
    })

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6">
      <div className="max-w-xl">
        <label
          htmlFor="implicit-tool-library-name"
          className="block text-sm text-gray dark:text-zinc-300"
        >
          Name
          <div className="mt-1">
            <Input
              variant="secondary"
              id="implicit-tool-library-name"
              name="name"
              required
              placeholder={suggested}
              value={value.name}
              disabled={disabled}
              onValueChange={(next) => onChange({ ...value, name: next ?? '' })}
            />
          </div>
        </label>
      </div>

      <div className="space-y-3">
        <MaterialsPicker
          value={value.materialFamilies}
          disabled={disabled}
          onChange={(materialFamilies) => onChange({ ...value, materialFamilies })}
        />
        {dropped.length > 0 ? (
          <p className="text-xs text-warning-darken dark:text-warning">
            {dropped.length === 1
              ? `${dropped[0]!.label} has its own tool list: not saved unless the library is used with it`
              : `${dropped.map((material) => material.label).join(', ')} have their own tool lists: not saved unless the library is used with them`}
          </p>
        ) : null}
        {/* Whether those materials share one list of tools or each has its own. */}
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray dark:text-zinc-300">Tools</span>
          <div role="group" aria-label="Tool lists">
            <Toggle
              value={perMaterial ? 'material' : 'all'}
              size="md"
              disabled={disabled}
              onValueChange={(next) => switchPerMaterial(next === 'material')}
            >
              <Toggle.Item value="all">Same for all</Toggle.Item>
              <Toggle.Item value="material">Per material</Toggle.Item>
            </Toggle>
          </div>
        </div>
      </div>

      {/* Enter in the table confirms what was typed — each field tidies it — rather than
          submitting the dialog around it and closing it mid-edit. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the section hears Enter from the table's fields as it bubbles up, to keep it from submitting the dialog; the section is no control itself */}
      <section
        aria-labelledby="available-tools-heading"
        className="space-y-2"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
            event.preventDefault()
          }
        }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3
            id="available-tools-heading"
            className="text-sm font-semibold text-gray-600 dark:text-zinc-100"
          >
            Available tools
          </h3>
        </div>
        {perMaterial && active ? (
          <Tabs value={active} onValueChange={setChosen} size="md">
            <Tabs.List>
              {scope.map((material) => (
                <Tabs.Tab key={material.code} value={material.code}>
                  {material.label}
                  {materialSettings[material.code] ? null : (
                    <span className="ml-1.5 font-normal text-gray-300 dark:text-zinc-500">
                      not set up
                    </span>
                  )}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs>
        ) : null}
        {current ? (
          <div className="overflow-x-auto rounded-xl border border-gray-100 dark:border-zinc-800">
            <table className="w-full min-w-[56rem] border-collapse text-sm">
              {/* Diameter and L/D as wide as what they hold, evenly spaced; Details takes the rest. */}
              <colgroup>
                <col className="w-[17%]" />
                <col className="w-px" />
                <col className="w-px" />
                <col className="w-px" />
                <col />
                <col className="w-12" />
              </colgroup>
              <thead>
                <tr className="text-left text-xs font-semibold text-gray-400 dark:text-zinc-400">
                  <th scope="col" className="py-2 pl-4 pr-3">
                    Tool type
                  </th>
                  <th scope="col" className="px-4 py-2 whitespace-nowrap">
                    Units
                  </th>
                  <th scope="col" className="px-4 py-2 whitespace-nowrap">
                    Diameters
                  </th>
                  <th scope="col" className="px-4 py-2 whitespace-nowrap">
                    Max L/D
                  </th>
                  <th scope="col" className="px-4 py-2 whitespace-nowrap">
                    Details
                  </th>
                  <th scope="col">
                    <span className="sr-only">More</span>
                  </th>
                </tr>
              </thead>
              {/* Each list its own rows, so a row's open panel and what it brought up are its own. */}
              {GROUPS.map((group) => {
                const rows = ROWS.filter((row) => group.rows.includes(row.id))
                const offRows = rows.filter(isOff)
                return (
                  <tbody key={`${target ?? 'all'}-${group.label}`}>
                    <tr className="border-t border-gray-100 bg-gray-50 dark:border-zinc-800 dark:bg-zinc-800/50">
                      <th
                        scope="colgroup"
                        colSpan={6}
                        className="px-4 py-1.5 text-left text-2xs font-semibold uppercase tracking-wider text-gray-400 dark:text-zinc-400"
                      >
                        {group.label}
                      </th>
                    </tr>
                    {[...rows.filter((row) => !offRows.includes(row)), ...offRows].map(
                      (row, index, ordered) => (
                        <Fragment key={row.id}>
                          {/* What is switched off waits at the group's foot. */}
                          {offRows.includes(row) &&
                          (index === 0 || !offRows.includes(ordered[index - 1]!)) ? (
                            <tr>
                              <td
                                colSpan={6}
                                className="px-4 pb-1 pt-3 text-2xs font-semibold uppercase tracking-wider text-gray-300 dark:text-zinc-500"
                              >
                                Disabled tool types
                              </td>
                            </tr>
                          ) : null}
                          <ToolRow
                            row={row}
                            settings={current}
                            expanded={expanded.has(`${target ?? 'all'}-${row.id}`)}
                            disabled={disabled}
                            onToggleExpanded={() => toggleExpanded(`${target ?? 'all'}-${row.id}`)}
                            onSettings={setCurrent}
                          />
                        </Fragment>
                      ),
                    )}
                  </tbody>
                )
              })}
            </table>
          </div>
        ) : target ? (
          <SetUpMaterial
            material={target}
            materialSettings={materialSettings}
            shared={value.settings}
            disabled={disabled}
            onStart={(settings) =>
              onChange({ ...value, materialSettings: { ...materialSettings, [target]: settings } })
            }
          />
        ) : null}
      </section>
    </div>
  )
}

/**
 * A material with no tool list of its own yet: start one from the defaults, or copy another
 * material's — or the shared list — to change from there.
 */
const SetUpMaterial: FC<{
  material: string
  materialSettings: MaterialToolSettings
  shared: ImplicitToolLibrarySettings
  disabled: boolean
  onStart: (settings: ImplicitToolLibrarySettings) => void
}> = ({ material, materialSettings, shared, disabled, onStart }) => {
  const label = (code: string) => materialClassInfo(code)?.label ?? code
  const sources = Object.entries(materialSettings).flatMap(([code, settings]) =>
    settings && code !== material ? [{ code, settings }] : [],
  )
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-gray-200 px-4 py-6 dark:border-zinc-700">
      <span className="text-sm text-gray-400 dark:text-zinc-400">
        {label(material)} has no tool list of its own yet.
      </span>
      <Button
        variant="secondary"
        disabled={disabled}
        onClick={() => onStart(defaultLibrarySettings('in'))}
      >
        Start from defaults
      </Button>
      <Menu>
        <Menu.Trigger
          nativeButton
          disabled={disabled}
          render={
            <Button variant="secondary" disabled={disabled}>
              <span className="flex items-center gap-1.5">
                Copy from…
                <CaretDownIcon weight="bold" className="size-3" aria-hidden />
              </span>
            </Button>
          }
        />
        <Menu.Popover className="min-w-56">
          {sources.map((source) => (
            <Menu.Item key={source.code} onClick={() => onStart(source.settings)}>
              {label(source.code)}
            </Menu.Item>
          ))}
          <Menu.Item onClick={() => onStart(shared)}>The all-materials list</Menu.Item>
        </Menu.Popover>
      </Menu>
    </div>
  )
}

const UNIT_CHOICES: ReadonlyArray<{ choice: SystemsChoice; short: string; label: string }> = [
  { choice: 'inch', short: 'in', label: 'Inch' },
  { choice: 'metric', short: 'mm', label: 'Metric' },
  { choice: 'both', short: 'in + mm', label: 'Inch and metric' },
]

/** A row's units, as one small menu: inch, metric, or both. */
const UnitsMenu: FC<{
  name: string
  systems: ReadonlyArray<ToolSystem>
  disabled: boolean
  onChange: (next: Array<ToolSystem>) => void
}> = ({ name, systems, disabled, onChange }) => {
  const current = systemsChoice(systems)
  return (
    <Menu>
      <Menu.Trigger
        nativeButton
        disabled={disabled}
        render={
          <button
            type="button"
            aria-label={`${name} units`}
            disabled={disabled}
            className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded px-2 text-sm text-gray-400 outline-none hover:bg-gray-50 hover:text-gray-600 focus-visible:ring-2 focus-visible:ring-info/75 disabled:cursor-not-allowed dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            {UNIT_CHOICES.find((each) => each.choice === current)?.short}
            <CaretDownIcon weight="bold" className="size-3" aria-hidden />
          </button>
        }
      />
      <Menu.Popover className="min-w-40">
        {UNIT_CHOICES.map(({ choice, label }) => (
          <Menu.Item key={choice} onClick={() => onChange(choiceSystems(choice))}>
            <span className="flex items-center gap-2">
              <span className="size-3.5 shrink-0">
                {choice === current ? (
                  <CheckIcon weight="bold" className="size-3.5 text-info" aria-hidden />
                ) : null}
              </span>
              {label}
            </span>
          </Menu.Item>
        ))}
      </Menu.Popover>
    </Menu>
  )
}

/** A unit said once, after the numbers it measures. */
const Unit: FC<{ system: ToolSystem }> = ({ system }) => (
  <span className="whitespace-nowrap text-xs text-gray-300 dark:text-zinc-400">
    {UNITS[system]}
  </span>
)

/** One labelled field of a row — `Ø`, `L/D`, `Radii` — its lines stacked where a row has both systems. */
interface RowItem {
  key: string
  /** Its label in the row: short, as a machinist reads it. */
  short: string
  /** Its label in the More panel, where there is room to say it in full. */
  label: string
  help?: string
  lines: ReactNode
  /** Whether a value of its own is set — which brings a More setting up into the row. */
  set?: boolean
}

/** A field's lines, one per system; a line with no unit of its own names its system. */
const linesOf = (
  systems: ReadonlyArray<ToolSystem>,
  render: (system: ToolSystem) => ReactNode,
  tagged = false,
): ReactNode => (
  <div className="space-y-1.5">
    {systems.map((system) => (
      <div key={system} className="flex items-center gap-2">
        {tagged && systems.length > 1 ? (
          <span className="w-6 whitespace-nowrap text-xs text-gray-300 dark:text-zinc-400">
            {UNITS[system]}
          </span>
        ) : null}
        {render(system)}
      </div>
    ))}
  </div>
)

/** A row's fields laid out in a line: each label, then its field. */
const ItemsLine: FC<{ items: ReadonlyArray<RowItem> }> = ({ items }) => (
  // Each field set off from the next by a rule, its label darker than the "to" and units inside it.
  <div className="flex flex-wrap items-start gap-y-2">
    {items.map((item, index) => (
      <div
        key={item.key}
        className={cn(
          'flex items-start gap-2',
          index > 0 && 'ml-5 border-l border-gray-100 pl-5 dark:border-zinc-700',
        )}
      >
        <Tooltip tip={item.help ?? null}>
          <span className="block whitespace-nowrap pt-1.5 text-xs font-semibold text-gray-500 dark:text-zinc-200">
            {item.short}
          </span>
        </Tooltip>
        {item.lines}
      </div>
    ))}
  </div>
)

/** Where a smallest is above a largest, said once under the row's fields. */
const RangeAlerts: FC<{
  lead: ToolFamily
  labelled: boolean
  backward: ReadonlyArray<readonly [ToolSystem, readonly [string, string]]>
}> = ({ lead, labelled, backward }) =>
  backward.map(([system, [min, max]]) => (
    <p
      key={`${system}-${min}`}
      role="alert"
      className="mt-1 whitespace-nowrap text-2xs text-danger"
    >
      {fieldOf(lead, min)?.label ?? min} is larger than{' '}
      {lowerFirst(fieldOf(lead, max)?.label ?? max)}
      {labelled ? ` (${system})` : ''}.
    </p>
  ))

/** How many More settings a row brings up once set, so it stays one readable line. */
const PROMOTED_MAX = 3

/**
 * A row's cells: its diameter (or threads), with both systems side by side on one line; its L/D;
 * the angles or radii that give it its shape; and the rest, which wait under More until set.
 */
const rowItems = ({
  row,
  lead,
  on,
  systems,
  settings,
  disabled,
  input,
  onSettings,
}: {
  row: ToolRowSpec
  lead: ToolFamily
  on: ReadonlyArray<ToolFamily>
  systems: ReadonlyArray<ToolSystem>
  settings: ImplicitToolLibrarySettings
  disabled: boolean
  input: (key: string, system: ToolSystem, everySystem?: boolean) => ReactNode
  onSettings: (next: ImplicitToolLibrarySettings) => void
}): {
  tap: boolean
  size: ReactNode
  ld: ReactNode | undefined
  shape: RowItem | undefined
  more: Array<RowItem>
} => {
  const families = on.length > 0 ? on : row.families
  const isSet = (keys: ReadonlyArray<string>) =>
    families.some((family) =>
      systems.some((system) => keys.some((key) => settings[family]?.[system]?.[key] !== undefined)),
    )
  const range = (min: string, max: string) => (system: ToolSystem) => (
    <>
      {input(min, system)}
      <To />
      {input(max, system)}
    </>
  )

  const charted = fieldOf(lead, 'minDiameter')
  const tap = Boolean(charted?.tapChart)
  const labelled = systems.length > 1
  // Both systems side by side on one line, a dot between them.
  const across = (render: (system: ToolSystem) => ReactNode, className?: string) => (
    <div className={cn('flex items-center gap-x-3', className)}>
      {systems.map((system, index) => (
        <Fragment key={system}>
          {index > 0 ? (
            <span className="text-gray-200 dark:text-zinc-600" aria-hidden>
              ·
            </span>
          ) : null}
          <div className="flex min-w-0 items-center gap-1.5">{render(system)}</div>
        </Fragment>
      ))}
    </div>
  )

  const size = tap ? (
    // Threads, read in full: each system half the width, its dropdowns filling it.
    <div className="grid grid-cols-2 gap-x-6">
      {systems.map((system) => (
        <div key={system} className="flex min-w-0 items-center gap-1.5">
          {labelled ? <Unit system={system} /> : null}
          <div className="min-w-0 flex-1">{input('minDiameter', system)}</div>
          <To />
          <div className="min-w-0 flex-1">{input('maxDiameter', system)}</div>
        </div>
      ))}
    </div>
  ) : charted?.drillChart ? (
    across((system) => (
      <>
        {labelled ? <Unit system={system} /> : null}
        <div className="w-28">{input('minDiameter', system)}</div>
        <To />
        <div className="w-28">{input('maxDiameter', system)}</div>
      </>
    ))
  ) : (
    across((system) => (
      <>
        {fieldOf(lead, 'diameter')
          ? input('diameter', system)
          : range('minDiameter', 'maxDiameter')(system)}
        <Unit system={system} />
      </>
    ))
  )
  // L/D has no unit: one value, set for every system the row has.
  const firstSystem = systems[0]
  const ld =
    fieldOf(lead, 'maxLengthOverDiameter') && firstSystem !== undefined
      ? input('maxLengthOverDiameter', firstSystem, true)
      : undefined
  const list =
    row.families.length === 1 ? FAMILY_FIELDS[lead].find((field) => field.list) : undefined
  const shape: RowItem | undefined = list
    ? {
        key: 'shape',
        short: list.quantity === 'angle' ? 'Angles' : 'Radii',
        label: list.label,
        lines: (
          <ShapeCell
            family={lead}
            systems={systems}
            settings={settings}
            disabled={disabled}
            onSettings={onSettings}
          />
        ),
      }
    : undefined

  const more: Array<RowItem> = [
    row.id === 'faceMill'
      ? {
          key: 'flutes',
          short: 'Flutes',
          label: 'Flutes',
          set: isSet(['minFluteCount', 'maxFluteCount']),
          lines: linesOf(
            systems,
            (system) => (
              <FluteCountInput
                name={row.label}
                families={row.families}
                system={system}
                labelled={systems.length > 1}
                settings={settings}
                disabled={disabled}
                onSettings={onSettings}
              />
            ),
            true,
          ),
        }
      : {
          key: 'flutes',
          short: 'Flutes',
          label: 'Flutes',
          set: isSet(['minFluteCount', 'maxFluteCount']),
          lines: linesOf(systems, range('minFluteCount', 'maxFluteCount'), true),
        },
    ...(fieldOf(lead, 'diameterIncrement')
      ? [
          {
            key: 'increment',
            short: 'Increment',
            label: 'Diameter increment',
            help: 'Make sizes only in steps of this — 1/16" gives 1/8, 3/16, 1/4… Blank: any size.',
            set: isSet(['diameterIncrement']),
            lines: linesOf(systems, (system) => input('diameterIncrement', system)),
          },
        ]
      : []),
    // Each type's own fields, a min and max read as one range.
    ...on.flatMap((family) =>
      FAMILY_FIELDS[family].flatMap((field): Array<RowItem> => {
        if (
          MAIN_KEYS.includes(field.key) ||
          field.list ||
          ['minFluteCount', 'maxFluteCount', 'diameterIncrement'].includes(field.key) ||
          FIELD_RANGES.some(([, max]) => max === field.key)
        ) {
          return []
        }
        const pair = FIELD_RANGES.find(([min]) => min === field.key)
        const named = pair
          ? field.label.replace(/^Min /, '')
          : (PANEL_LABELS[`${family}.${field.key}`] ?? field.label)
        const label = `${named.charAt(0).toUpperCase()}${named.slice(1)}`
        return [
          {
            key: `${family}-${field.key}`,
            short: SHORT_LABELS[field.key] ?? label,
            label,
            set: isSet(pair ? [...pair] : [field.key]),
            lines: linesOf(
              systems,
              pair ? range(pair[0], pair[1]) : (system) => input(field.key, system),
              field.quantity !== 'length',
            ),
          },
        ]
      }),
    ),
  ]
  return { tap, size, ld, shape, more }
}

/**
 * The inputs for some types at once, in their row's systems: what they show, and what typing does.
 * Typed, a value is set for every one of the types; shown, it is theirs — or blank and "Per type"
 * where they differ. A value with no unit is one for both systems.
 */
const inputsFor = ({
  name,
  families,
  shownFamilies,
  systems,
  settings,
  disabled,
  onSettings,
}: {
  name: string
  families: ReadonlyArray<ToolFamily>
  shownFamilies: ReadonlyArray<ToolFamily>
  systems: ReadonlyArray<ToolSystem>
  settings: ImplicitToolLibrarySettings
  disabled: boolean
  onSettings: (next: ImplicitToolLibrarySettings) => void
}) => {
  const labelled = systems.length > 1
  const differ = (system: ToolSystem, key: string) =>
    new Set(
      shownFamilies
        .filter((family) => fieldOf(family, key))
        .map((family) => effectiveValue(settings, family, system, key)),
    ).size > 1

  const backwardIn = (system: ToolSystem) =>
    backwardPairs(['minDiameter', 'maxDiameter', 'minFluteCount', 'maxFluteCount'], (key) => {
      if (differ(system, key)) {
        return undefined
      }
      const shown = sharedField(settings, shownFamilies, system, key)
      return shown?.value ?? shown?.fallback
    })

  /** A field in one system — or, `everySystem`, one value shown once and set for them all. */
  const input = (key: string, system: ToolSystem, everySystem = false): ReactNode => {
    const shown = sharedField(settings, shownFamilies, system, key)
    if (!shown) {
      return null
    }
    const mixed = differ(system, key)
    const label = `${name} ${lowerFirst(shown.field.label)}${labelled && !everySystem ? `, ${system}` : ''}`
    const invalid = backwardIn(system).flat().includes(key)
    const onChange = (next: number | undefined) =>
      onSettings(
        (everySystem ? systems : [system]).reduce(
          (updated, each) => setSharedValue(updated, families, each, key, next),
          settings,
        ),
      )
    if (shown.field.tapChart || shown.field.drillChart) {
      const chart = shown.field.tapChart ? tapChart(system) : drillChart(system)
      const fallback = chart.find((size) => size.diameter === shown.fallback)
      return (
        <ChartInput
          label={label}
          field={shown.field}
          sizes={chart}
          value={shown.value}
          placeholder={
            fallback
              ? fallback.size
              : shown.fallback !== undefined
                ? lengthText(shown.fallback, UNITS[system])
                : shown.field.key === 'minDiameter'
                  ? 'Smallest'
                  : 'Largest'
          }
          units={UNITS[system]}
          invalid={invalid}
          disabled={disabled}
          onChange={onChange}
        />
      )
    }
    return (
      <SettingInput
        label={label}
        id={`${families.join('-')}-${system}-${key}`}
        field={shown.field}
        units={UNITS[system]}
        value={mixed ? undefined : shown.value}
        fallback={shown.fallback}
        {...(mixed ? { placeholder: 'Per type' } : {})}
        bare={MAIN_KEYS.includes(key)}
        invalid={invalid}
        disabled={disabled}
        onChange={onChange}
      />
    )
  }

  const backward = systems.flatMap((system) =>
    backwardIn(system).map((pair) => [system, pair] as const),
  )
  return { input, backward }
}

/**
 * One tool's row: a switch, its units, and its fields in a line, each labelled where it stands —
 * diameter, L/D, and the angles or radii that give it its shape. The arrow opens the rest; any of
 * those set comes up into the row when the panel closes, a few at most, so the row stays readable.
 * Nothing moves while the panel is open, so a field never jumps out from under the cursor.
 *
 * The endmills' row sets all three kinds at once; opened, it lists flat, bull nose and ball, each
 * with a switch and sizes of its own.
 */
const ToolRow: FC<{
  row: ToolRowSpec
  settings: ImplicitToolLibrarySettings
  expanded: boolean
  disabled: boolean
  onToggleExpanded: () => void
  onSettings: (next: ImplicitToolLibrarySettings) => void
}> = ({ row, settings, expanded, disabled, onToggleExpanded, onSettings }) => {
  const { families } = row
  const on = families.filter((family) => isOn(settings, family))
  // The kinds whose values the row shows: those on, else all of them.
  const shownFamilies = on.length > 0 ? on : families
  const lead = on[0] ?? families[0]
  const systems = familySystems(settings[lead])
  const name = row.label
  const kinds = families.length > 1
  const panelId = `${row.id}-more`
  const { input, backward } = inputsFor({
    name,
    families,
    shownFamilies,
    systems,
    settings,
    disabled,
    onSettings,
  })
  const { tap, size, ld, shape, more } = rowItems({
    row,
    lead,
    on,
    systems,
    settings,
    disabled,
    input,
    onSettings,
  })
  const setKeys = () => more.filter((item) => item.set).map((item) => item.key)
  const [promoted, setPromoted] = useState<ReadonlyArray<string>>(setKeys)
  const up = more.filter((item) => promoted.includes(item.key)).slice(0, PROMOTED_MAX)
  const waiting = more.filter((item) => !up.includes(item))

  const toggle = () => {
    // Closing, what was set comes up into the row; opening moves nothing.
    if (expanded) {
      setPromoted(setKeys())
    }
    onToggleExpanded()
  }

  const switchAll = (enabled: boolean) =>
    onSettings(
      families.reduce((next, family) => withFamilyEnabled(next, family, enabled), settings),
    )

  const switchKind = (family: ToolFamily, enabled: boolean) => {
    const next = withFamilyEnabled(settings, family, enabled)
    // A kind switched on takes the row's systems, so the row stays one.
    onSettings(
      enabled && on.length > 0
        ? withSystems(next, [family], familySystems(settings[on[0]!]))
        : next,
    )
  }

  const nameCell = (
    <td className="py-2.5 pl-4 pr-3 align-top">
      <label className="flex items-center gap-3 pt-0.5">
        <Switch
          checked={on.length > 0}
          disabled={disabled}
          aria-label={name}
          onCheckedChange={(checked) => switchAll(checked)}
        />
        <span
          className={cn(
            'whitespace-nowrap font-medium',
            on.length > 0 ? 'text-gray-600 dark:text-zinc-100' : 'text-gray-300 dark:text-zinc-500',
          )}
        >
          {name}
        </span>
        {kinds && on.length > 0 && on.length < families.length ? (
          <span className="whitespace-nowrap text-xs text-gray-300 dark:text-zinc-400">
            {on.length} of {families.length}
          </span>
        ) : null}
      </label>
    </td>
  )

  if (on.length === 0) {
    return (
      <tr className="border-t border-gray-100 dark:border-zinc-800">
        {nameCell}
        <td colSpan={5} />
      </tr>
    )
  }

  const details = [...(shape ? [shape] : []), ...up]
  return (
    <>
      <tr className="border-t border-gray-100 dark:border-zinc-800">
        {nameCell}
        <td className="px-4 py-2 align-top">
          <UnitsMenu
            name={name}
            systems={systems}
            disabled={disabled}
            onChange={(next) => onSettings(withSystems(settings, families, next))}
          />
        </td>
        {tap ? (
          // Taps have only their threads, read in full across the row's columns.
          <td colSpan={3} className="px-4 py-2 align-top">
            {size}
            {details.length > 0 ? (
              <div className="mt-2">
                <ItemsLine items={details} />
              </div>
            ) : null}
            <RangeAlerts lead={lead} labelled={systems.length > 1} backward={backward} />
          </td>
        ) : (
          <>
            <td className="px-4 py-2 whitespace-nowrap align-top">
              {size}
              <RangeAlerts lead={lead} labelled={systems.length > 1} backward={backward} />
            </td>
            <td className="px-4 py-2 align-top">{ld}</td>
            <td className="px-4 py-2 align-top">
              {details.length > 0 ? <ItemsLine items={details} /> : null}
            </td>
          </>
        )}
        <td className="py-2 pr-3 align-top">
          <div className="flex justify-end">
            <IconButton
              aria-label={`More ${name.toLowerCase()} settings`}
              aria-expanded={expanded}
              aria-controls={panelId}
              variant="muted"
              onClick={toggle}
            >
              <CaretDownIcon
                weight="bold"
                className={cn('transition-transform', expanded && 'rotate-180')}
              />
            </IconButton>
          </div>
        </td>
      </tr>
      {expanded && kinds
        ? families.map((family) => (
            <KindRow
              key={family}
              family={family}
              systems={systems}
              on={on.includes(family)}
              settings={settings}
              disabled={disabled}
              onSwitch={(enabled) => switchKind(family, enabled)}
              onSettings={onSettings}
            />
          ))
        : null}
      {expanded && waiting.length > 0 ? (
        <tr id={panelId}>
          <td colSpan={6} className="px-4 pb-4 pt-1">
            <div className="rounded-lg bg-gray-50 px-4 py-3 dark:bg-zinc-800/50">
              <div className="grid gap-x-10 gap-y-3 md:grid-cols-2">
                {waiting.map((item) => (
                  <div key={item.key} className="flex items-start gap-4">
                    <Tooltip tip={item.help ?? null}>
                      <span className="block w-44 shrink-0 truncate pt-1.5 text-sm text-gray-400 dark:text-zinc-400">
                        {item.label}
                      </span>
                    </Tooltip>
                    {item.lines}
                  </div>
                ))}
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}

/** One endmill kind, in its opened row: its own switch, and its diameter, L/D and radii in the grid. */
const KindRow: FC<{
  family: ToolFamily
  systems: ReadonlyArray<ToolSystem>
  on: boolean
  settings: ImplicitToolLibrarySettings
  disabled: boolean
  onSwitch: (enabled: boolean) => void
  onSettings: (next: ImplicitToolLibrarySettings) => void
}> = ({ family, systems, on, settings, disabled, onSwitch, onSettings }) => {
  const name = FAMILY_LABELS[family]
  const { input, backward } = inputsFor({
    name,
    families: [family],
    shownFamilies: [family],
    systems,
    settings,
    disabled,
    onSettings,
  })
  const { size, ld, shape } = rowItems({
    row: { id: family, label: name, families: [family] },
    lead: family,
    on: [family],
    systems,
    settings,
    disabled,
    input,
    onSettings,
  })
  return (
    <tr>
      <td className="py-1.5 pl-10 pr-3 align-top">
        <label className="flex items-center gap-3 pt-0.5">
          <Switch
            checked={on}
            disabled={disabled}
            aria-label={name}
            onCheckedChange={(checked) => onSwitch(checked)}
          />
          <span
            className={cn(
              'whitespace-nowrap text-sm',
              on ? 'text-gray-600 dark:text-zinc-100' : 'text-gray-300 dark:text-zinc-500',
            )}
          >
            {KIND_LABELS[family] ?? name}
          </span>
        </label>
      </td>
      <td />
      {on ? (
        <>
          <td className="px-4 py-1.5 whitespace-nowrap align-top">
            {size}
            <RangeAlerts lead={family} labelled={systems.length > 1} backward={backward} />
          </td>
          <td className="px-4 py-1.5 align-top">{ld}</td>
          <td className="px-4 py-1.5 align-top">{shape ? <ItemsLine items={[shape]} /> : null}</td>
          <td />
        </>
      ) : (
        <td colSpan={4} className="px-2 py-2 align-top text-xs text-gray-300 dark:text-zinc-500">
          Off
        </td>
      )}
    </tr>
  )
}

/**
 * A type's list in the row — a chamfer tool's tip angles, a bull nose's or corner rounder's radii —
 * which says what shape the tool is. Radii are a list per system.
 */
const ShapeCell: FC<{
  family: ToolFamily
  systems: ReadonlyArray<ToolSystem>
  settings: ImplicitToolLibrarySettings
  disabled: boolean
  onSettings: (next: ImplicitToolLibrarySettings) => void
}> = ({ family, systems, settings, disabled, onSettings }) => {
  const field = FAMILY_FIELDS[family].find((each) => each.list)
  if (!field) {
    return null
  }
  // Angles have no unit: one list for every system. Radii are lengths: a list per system, side by side.
  const lengths = field.quantity === 'length'
  return (
    <div className="flex items-center gap-x-3">
      {(lengths ? systems : systems.slice(0, 1)).map((system) => (
        <ListInput
          key={system}
          name={FAMILY_LABELS[family]}
          family={family}
          field={field}
          system={system}
          targets={lengths ? [system] : systems}
          labelled={lengths && systems.length > 1}
          settings={settings}
          disabled={disabled}
          onSettings={onSettings}
        />
      ))}
    </div>
  )
}

/** The face mill's flute count: one number, its fewest and most alike. */
const FluteCountInput: FC<{
  name: string
  families: ReadonlyArray<ToolFamily>
  system: ToolSystem
  labelled: boolean
  settings: ImplicitToolLibrarySettings
  disabled: boolean
  onSettings: (next: ImplicitToolLibrarySettings) => void
}> = ({ name, families, system, labelled, settings, disabled, onSettings }) => {
  const low = sharedField(settings, families, system, 'minFluteCount')
  const high = sharedField(settings, families, system, 'maxFluteCount')
  if (!low || !high) {
    return null
  }
  return (
    <SettingInput
      label={`${name} flute count${labelled ? `, ${system}` : ''}`}
      id={`${families.join('-')}-${system}-flute-count`}
      field={low.field}
      units={UNITS[system]}
      value={low.value !== undefined && low.value === high.value ? low.value : undefined}
      fallback={undefined}
      invalid={false}
      disabled={disabled}
      onChange={(next) =>
        onSettings(
          ['minFluteCount', 'maxFluteCount'].reduce(
            (updated, key) => setSharedValue(updated, families, system, key, next),
            settings,
          ),
        )
      }
    />
  )
}

/**
 * A list as a machinist writes one, separated by commas — angles (`60, 90, 120`) or lengths in the
 * field's units (`0.015, 0.03, 1/16`) — each value once and in order; undefined when one does not
 * read. Angles may also be separated by spaces; lengths may not, as `1 1/4` is one length.
 */
export const parseList = (
  text: string,
  quantity: ToolField['quantity'],
  units: Units,
): Array<number> | undefined => {
  const parts = text
    .split(quantity === 'angle' ? /[\s,;]+/ : /[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
  const values = parts.map((part) => {
    if (quantity === 'angle') {
      const angle = Number(part.replace(/°$/, ''))
      return Number.isFinite(angle) && angle > 0 && angle < 180 ? angle : undefined
    }
    const mm = parseToolLength(part, units)
    return mm !== undefined && mm > 0 ? mm : undefined
  })
  return values.every((each): each is number => each !== undefined)
    ? [...new Set(values)].sort((a, b) => a - b)
    : undefined
}

/**
 * A list field — a chamfer tool's tip angles, a bull nose's corner radii — typed with commas. What is
 * typed is kept while the field has focus; leaving it shows the list tidied. Angles are one list for
 * both systems; lengths are a list per system.
 */
const ListInput: FC<{
  name: string
  family: ToolFamily
  field: ToolField
  system: ToolSystem
  /** The systems a value typed is set for: its own, or — for angles — every one. */
  targets: ReadonlyArray<ToolSystem>
  labelled: boolean
  settings: ImplicitToolLibrarySettings
  disabled: boolean
  onSettings: (next: ImplicitToolLibrarySettings) => void
}> = ({ name, family, field, system, targets, labelled, settings, disabled, onSettings }) => {
  const [draft, setDraft] = useState<string | null>(null)
  const units = UNITS[system]
  const values = listValue(settings, family, system, field.key)
  const shown = values
    ? values
        .map((value) => (field.quantity === 'length' ? lengthText(value, units) : String(value)))
        .join(', ')
    : ''
  const unreadable =
    draft !== null && draft.trim() !== '' && parseList(draft, field.quantity, units) === undefined
  return (
    <Tooltip tip={fieldHelp(field)}>
      <div className="w-40">
        <Input
          variant="secondary"
          className={DEFAULT_LOOK}
          id={`${family}-${system}-${field.key}`}
          name={`${family}-${system}-${field.key}`}
          aria-label={`${name} ${lowerFirst(field.label)}${labelled ? `, ${system}` : ''}`}
          autoComplete="off"
          suffix={field.quantity === 'length' ? units : '°'}
          invalid={unreadable}
          placeholder={
            field.quantity !== 'length'
              ? 'e.g. 60, 90'
              : units === 'mm'
                ? 'e.g. 0.5, 1'
                : 'e.g. 0.015, 0.03'
          }
          value={draft ?? shown}
          disabled={disabled}
          onValueChange={(next) => {
            const text = next ?? ''
            setDraft(text)
            const parsed = text.trim() === '' ? [] : parseList(text, field.quantity, units)
            if (parsed !== undefined) {
              onSettings(
                targets.reduce(
                  (updated, each) =>
                    setFamilyValue(
                      updated,
                      family,
                      each,
                      field.key,
                      parsed.length > 0 ? parsed : undefined,
                    ),
                  settings,
                ),
              )
            }
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              setDraft(null)
            }
          }}
        />
      </div>
    </Tooltip>
  )
}

/**
 * The materials a library is meant for, always in view: a guide, not a limit. A part's tool crib
 * warns of a library not meant for its material, and one meant for none in particular suits them
 * all — which "All materials" says, lit while nothing else is.
 */
const MaterialsPicker: FC<{
  value: ReadonlyArray<string>
  disabled: boolean
  onChange: (next: Array<string>) => void
}> = ({ value, disabled, onChange }) => (
  <div role="group" aria-label="Use with" className="space-y-1.5">
    <span aria-hidden className="text-sm text-gray dark:text-zinc-300">
      Use with
    </span>
    <div className="flex flex-wrap gap-2">
      <Chip pressed={value.length === 0} disabled={disabled} onClick={() => onChange([])}>
        All materials
      </Chip>
      {MATERIAL_OPTIONS.map((material) => {
        const pressed = value.includes(material.code)
        return (
          <Chip
            key={material.code}
            pressed={pressed}
            disabled={disabled}
            onClick={() =>
              onChange(
                MATERIAL_OPTIONS.map((option) => option.code).filter((code) =>
                  code === material.code ? !pressed : value.includes(code),
                ),
              )
            }
          >
            {material.label}
          </Chip>
        )
      })}
    </div>
  </div>
)

/** These families sized in `systems`, their values in every system kept. */
const withSystems = (
  settings: ImplicitToolLibrarySettings,
  families: ReadonlyArray<ToolFamily>,
  systems: ReadonlyArray<ToolSystem>,
): ImplicitToolLibrarySettings =>
  families.reduce(
    (next, family) => ({
      ...next,
      [family]: withFamilySystems(next[family] ?? { enabled: true }, systems),
    }),
    settings,
  )

const To: FC = () => (
  <span className="text-xs text-gray-300 dark:text-zinc-500" aria-hidden>
    –
  </span>
)

interface SettingInputProps {
  /** The input's accessible name. */
  label: string
  id: string
  field: ToolField
  units: Units
  /** Undefined is unset — the default. */
  value: number | undefined
  /** What a blank field comes to, shown as its placeholder. */
  fallback: number | undefined
  /** Shown in place of the default when blank means something else — "Per type". */
  placeholder?: string
  /** Without its unit, which the row says once after the range; narrower for it. */
  bare?: boolean

  invalid: boolean
  disabled: boolean
  onChange: (next: number | undefined) => void
}

/** One value: a length (fractions welcome in inches), or a ratio, angle or count. */
const SettingInput: FC<SettingInputProps> = (props) =>
  props.field.quantity === 'length' ? <LengthInput {...props} /> : <NumberInput {...props} />

/**
 * A length, typed as a machinist writes it — `1/4`, `1-1/4` or `0.25` in inches, mm in metric — or
 * picked from the common sizes. What is typed is kept while the field has focus, so a half-typed
 * fraction is not rewritten under the cursor; leaving the field shows the stored value again.
 */
const LengthInput: FC<SettingInputProps> = ({
  label,
  id,
  field,
  units,
  value,
  fallback,
  placeholder,
  bare = false,
  invalid,
  disabled,
  onChange,
}) => {
  const [draft, setDraft] = useState<string | null>(null)
  const unreadable =
    draft !== null && draft.trim() !== '' && parseToolLength(draft, units) === undefined

  return (
    <Tooltip tip={fieldHelp(field)}>
      <div className={bare ? 'w-[4.5rem]' : 'w-28'}>
        <Input
          variant="secondary"
          id={id}
          name={id}
          aria-label={label}
          className={DEFAULT_LOOK}
          inputMode="decimal"
          autoComplete="off"
          textEnd
          suffix={bare ? undefined : units}
          invalid={invalid || unreadable}
          placeholder={
            placeholder ?? (fallback === undefined ? 'Auto' : lengthText(fallback, units))
          }
          value={draft ?? (value === undefined ? '' : lengthText(value, units))}
          disabled={disabled}
          onValueChange={(next) => {
            const text = next ?? ''
            setDraft(text)
            if (text.trim() === '') {
              onChange(undefined)
              return
            }
            const mm = parseToolLength(text, units)
            if (mm !== undefined) {
              onChange(mm)
            }
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              setDraft(null)
            }
          }}
        />
      </div>
    </Tooltip>
  )
}

const NumberInput: FC<SettingInputProps> = ({
  label,
  id,
  field,
  units,
  value,
  fallback,
  placeholder,
  bare = false,
  invalid,
  disabled,
  onChange,
}) => {
  const suffix = SUFFIXES[field.quantity](units)
  const blank = field.quantity === 'count' ? 'Any' : 'Auto'
  return (
    <Tooltip tip={fieldHelp(field)}>
      <div className={field.quantity === 'count' || bare ? 'w-16' : 'w-24'}>
        <Input
          variant="secondary"
          id={id}
          name={id}
          aria-label={label}
          className={DEFAULT_LOOK}
          type="number"
          min="0"
          step={stepFor(field.quantity, units)}
          textEnd
          suffix={bare ? undefined : suffix || undefined}
          invalid={invalid}
          placeholder={
            placeholder ??
            (fallback === undefined ? blank : String(toInput(field.quantity, fallback, units)))
          }
          value={value === undefined ? '' : String(toInput(field.quantity, value, units))}
          disabled={disabled}
          onValueChange={(next) => {
            const parsed = Number(next ?? '')
            onChange(
              next && Number.isFinite(parsed)
                ? fromInput(field.quantity, parsed, units)
                : undefined,
            )
          }}
        />
      </div>
    </Tooltip>
  )
}

/** A size a chart offers, as its picker lists it: `1/4 — 20 UNC, 28 UNF`, `#80 — 0.0135"`, `6.5`. */
interface ChartSize {
  size: string
  diameter: number
  detail?: string | undefined
}

const tapChart = (system: ToolSystem): Array<ChartSize> =>
  TAP_CHARTS[system].map((tap) => ({
    size: tap.size,
    diameter: tap.diameter,
    detail: tap.threads.join(', '),
  }))

const drillChart = (system: ToolSystem): Array<ChartSize> =>
  DRILL_CHARTS[system].map((drill) => ({
    size: drill.size,
    diameter: drill.diameter,
    detail: drill.decimal,
  }))

const sizeLabel = (size: ChartSize, units: Units): string =>
  size.detail ? `${size.size} — ${size.detail}` : `${size.size} ${units}`

/**
 * A bound picked from a chart — taps by thread, drills by number, letter, fraction or metric size —
 * stored as its diameter. A value saved off the chart is offered too, as its decimal, so it shows.
 */
const ChartInput: FC<{
  label: string
  field: ToolField
  sizes: ReadonlyArray<ChartSize>
  value: number | undefined
  placeholder: string
  units: Units
  invalid: boolean
  disabled: boolean
  onChange: (next: number | undefined) => void
}> = ({ label, field, sizes, value, placeholder, units, invalid, disabled, onChange }) => {
  const onChart = sizes.find((size) => size.diameter === value)
  const offChart =
    value !== undefined && !onChart
      ? { size: lengthText(value, units), diameter: value }
      : undefined
  const items = offChart ? [offChart, ...sizes] : [...sizes]
  const chosen = onChart ?? offChart
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'flex w-full min-w-28 [&>span]:min-w-0 [&>span]:flex-1',
        invalid && 'rounded-lg ring-1 ring-danger',
        // A default reads as one — greyed like a blank field's placeholder — until a size is picked.
        !chosen && '[&_button_div]:!text-gray-300 dark:[&_button_div]:!text-zinc-500',
      )}
    >
      {/* The whole size on hover, should the field be too narrow to show it all. */}
      <Tooltip tip={chosen ? sizeLabel(chosen, units) : fieldHelp(field)}>
        <div className="w-full">
          <Combobox<ChartSize>
            items={items}
            value={chosen ?? null}
            onValueChange={(size) => onChange(size?.diameter)}
            // Typed as the kit has them, but the combobox hands over null where nothing is chosen.
            itemToStringLabel={(size: ChartSize | null) => (size ? sizeLabel(size, units) : '')}
            itemToStringValue={(size: ChartSize | null) => size?.size ?? ''}
            isItemEqualToValue={(a: ChartSize | null, b: ChartSize | null) => a?.size === b?.size}
            disabled={disabled}
            size="md"
            variant="secondary"
          >
            <Combobox.Button placeholder={placeholder} />
            <Combobox.Input placeholder="Search sizes…" />
            <Combobox.Popover>
              <Combobox.List>
                {(size: ChartSize) => (
                  <Combobox.Item key={size.size} value={size}>
                    {size.size}{' '}
                    <span className="text-gray-300 dark:text-zinc-400">
                      {size.detail ? `— ${size.detail}` : units}
                    </span>
                  </Combobox.Item>
                )}
              </Combobox.List>
              <Combobox.Empty>No sizes found.</Combobox.Empty>
            </Combobox.Popover>
          </Combobox>
        </div>
      </Tooltip>
    </div>
  )
}
