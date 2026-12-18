import {
  CalculatorIcon,
  CaretDownIcon,
  CubeIcon,
  GearSixIcon,
  FlowArrowIcon,
  PackageIcon,
  StackIcon,
  WarningOctagonIcon,
  WrenchIcon,
  type Icon,
} from '@phosphor-icons/react'
import { Combobox, Tooltip } from '@toolpath/ui'
import type { FC, ReactNode } from 'react'
import { useAccountCurrency } from '../account/currency-context'
import type {
  EstimateProfileSummary,
  ExplicitToolLibrarySummary,
  ImplicitToolLibrarySummary,
  ProcessSummary,
  StockProfileSummary,
} from '../api'
import { FieldPopover } from '../common/field-popover'
import { STOCK_LABELS, type ToolCrib } from '@toolpath/quoting/inputs'
import { RuleSetChecklist, ruleSetsLabel } from '../profiles/dfm-rule-set-picker'
import {
  chooseCrib,
  chooseDfmRuleSets,
  chooseMachine,
  chooseMaterial,
  chooseProcess,
  chooseStock,
  cribNames,
  fallbackStockProfile,
  cribView,
  stockSelection,
  type PartDraft,
} from '../profiles/part-inputs'
import {
  loadedProfiles,
  profilesLoaded,
  type PartProfileStates,
} from '../profiles/part-inputs-fields'
import { describeProcess } from '../profiles/profile-descriptions'
import { ESTIMATE_KIND, MACHINE_KIND, MATERIAL_KIND } from '../profiles/profile-kinds'
import { StockInputFields, type StockSelection } from '../profiles/stock-input-fields'
import { ToolCribPicker } from '../profiles/tool-crib-picker'
import type { ProfilesState } from '../profiles/use-profiles'

export interface UploadRow {
  file: File
  draft: PartDraft
  /** The estimate profile it is priced at, or blank for its quote's. Not a planning input. */
  estimateProfileId: string
}

/** The one value every row shares, or null when they differ. */
const shared = <Value,>(values: Array<Value>, key: (value: Value) => string): Value | null =>
  values.length > 0 && values.every((value) => key(value) === key(values[0]!)) ? values[0]! : null

const cribKey = (crib: ToolCrib) => crib.map(({ kind, id }) => `${kind}:${id}`).join(',')

/** What an option column's cells are: as wide as what they say, up to a limit, and no wider. */
const OPTION = 'w-px whitespace-nowrap'

const blankAsNull = (text: string | undefined): string | null =>
  text === undefined || text === '' ? null : text

/**
 * What each file of an upload is quoted with: one row per file — one file, too — each with its own
 * process, material, machine, tool crib, stock and DFM rule sets. Picking a process fills a row's
 * material, machine, crib, stock and rule sets from it (`chooseProcess`); each stays a cell of its
 * own to change, and a change keeps the process the row was started from. The material and machine are searchable
 * dropdowns — opened, the cell becomes a search box, so a shop with dozens of materials types "304"
 * rather than scrolling; the crib, stock and rule sets open their controls in a popover.
 *
 * The first row, "All parts", sets a column for every file at once. It is tinted and set apart
 * from the files below, since it is a control rather than a part; it shows the shared choice, or
 * "Mixed" when the rows differ.
 *
 * The option columns are as wide as their choices, each cut short past a limit; the file names
 * take what is left, cut short too, so the table fits the dialog rather than scrolling across it.
 *
 * Every choice follows the same rules as the single-part fields (`src/profiles/part-inputs.ts`): a
 * material chosen for a row moves that row's crib along with it unless somebody chose the crib, and
 * the crib, stock and rule set cells open the same controls Plan Part shows. The last column is what
 * it is priced at: its quote's estimate profile, unless one of its own is chosen.
 */
export const PartInputsTable: FC<{
  /** The rows as drawn, their blanks filled with the workspace's defaults. */
  rows: Array<UploadRow>
  profiles: PartProfileStates
  processes: ProfilesState<ProcessSummary>
  stocks: ProfilesState<StockProfileSummary>
  estimateProfiles: ProfilesState<EstimateProfileSummary>
  disabled: boolean
  onChange: (rows: Array<UploadRow>) => void
}> = ({ rows, profiles, processes, stocks, estimateProfiles, disabled, onChange }) => {
  const { materials, machines, libraries, explicitLibraries, ruleSets } = profiles
  const { currency } = useAccountCurrency()
  // A process is checked against every list before a row takes it (`liveProcessSettings`).
  const profilesReady = profilesLoaded(profiles)
  /** The profile a row names, or null where it names none (blank) or one not in the list. */
  const materialOf = (id: string | null) =>
    id ? (materials.profiles.find((material) => material.id === id) ?? null) : null
  const machineOf = (id: string | null) =>
    id ? (machines.profiles.find((machine) => machine.id === id) ?? null) : null

  /**
   * Change the rows at `indexes` — every row for "All parts", one for its own row. Any edit decides
   * the row's process, so a default process that arrives after it is never put over it.
   */
  const updateRows = (indexes: Array<number>, change: (row: UploadRow) => UploadRow) =>
    onChange(
      rows.map((row, index) => {
        if (!indexes.includes(index)) {
          return row
        }
        const changed = change(row)
        return { ...changed, draft: { ...changed.draft, processChosen: true } }
      }),
    )
  const update = (indexes: Array<number>, change: (draft: PartDraft) => PartDraft) =>
    updateRows(indexes, (row) => ({ ...row, draft: change(row.draft) }))

  const all = rows.map((_, index) => index)
  const drafts = rows.map((row) => row.draft)
  const sharedProcessId = shared(
    drafts.map((draft) => draft.inputs.processId ?? ''),
    (id) => id,
  )
  const sharedMaterialId = shared(
    drafts.map((draft) => draft.inputs.materialId),
    (id) => id,
  )
  const sharedMachineId = shared(
    drafts.map((draft) => draft.inputs.machineProfileId),
    (id) => id,
  )
  const sharedCrib = shared(
    drafts.map((draft) => draft.inputs.toolCrib),
    cribKey,
  )
  // A row naming no stock profile is uploaded on its process's, else the workspace's first
  // (`fallbackStockProfile`), so it shares that one's.
  const fallbackOf = (draft: PartDraft) =>
    fallbackStockProfile(
      stocks.profiles,
      processes.profiles.find((process) => process.id === draft.inputs.processId),
    )
  const sharedStock = shared(drafts, (draft) =>
    draft.inputs.machiningStock
      ? JSON.stringify(draft.inputs.machiningStock)
      : `profile:${draft.inputs.stockProfileId ?? fallbackOf(draft)?.id ?? ''}`,
  )
  const sharedFallback = shared(drafts.map(fallbackOf), (stock) => stock?.id ?? '')
  const sharedRuleSetIds = shared(
    drafts.map((draft) => draft.inputs.dfmRuleSetIds ?? []),
    (ids) => ids.join(','),
  )
  const sharedEstimateId = shared(
    rows.map((row) => row.estimateProfileId),
    (id) => id,
  )

  const cells = (
    indexes: Array<number>,
    partName: string,
    /** Each null where the cell stands for several rows whose choices differ. */
    inputs: {
      /** Blank for none. */
      processId: string | null
      materialId: string | null
      machineProfileId: string | null
      toolCrib: ToolCrib | null
      stock: StockSelection | null
      /** The stock profile it is saved with where it names none (`fallbackStockProfile`). */
      stockFallback: StockProfileSummary | undefined
      dfmRuleSetIds: Array<string> | null
      estimateProfileId: string | null
    },
  ) => (
    <>
      <td className={`${OPTION} px-1 py-1 align-top`}>
        <ProcessCell
          partName={partName}
          processes={processes}
          value={inputs.processId}
          disabled={disabled || !profilesReady}
          onChoose={(id) =>
            update(indexes, (each) =>
              chooseProcess(
                each,
                processes.profiles.find((process) => process.id === id) ?? null,
                loadedProfiles(profiles),
              ),
            )
          }
        />
      </td>
      <td className={`${OPTION} px-1 py-1 align-top`}>
        <ProfileCell
          kind="Material"
          partName={partName}
          Icon={CubeIcon}
          state={materials}
          value={materialOf(inputs.materialId)}
          mixed={inputs.materialId === null}
          describe={(material) => MATERIAL_KIND.describe(material, currency)}
          disabled={disabled}
          onChoose={(material) =>
            update(indexes, (each) => chooseMaterial(each, material, loadedProfiles(profiles)))
          }
        />
      </td>
      <td className={`${OPTION} px-1 py-1 align-top`}>
        <ProfileCell
          kind="Machine"
          partName={partName}
          Icon={GearSixIcon}
          state={machines}
          value={machineOf(inputs.machineProfileId)}
          mixed={inputs.machineProfileId === null}
          describe={(machine) => MACHINE_KIND.describe(machine, currency)}
          disabled={disabled}
          onChoose={(machine) => update(indexes, (each) => chooseMachine(each, machine))}
        />
      </td>
      <td className={`${OPTION} px-1 py-1 align-top`}>
        <CribCell
          partName={partName}
          crib={inputs.toolCrib}
          libraries={libraries}
          explicitLibraries={explicitLibraries}
          materialFamily={blankAsNull(materialOf(inputs.materialId)?.family)}
          disabled={disabled}
          onChange={(toolCrib) => update(indexes, (each) => chooseCrib(each, toolCrib))}
        />
      </td>
      <td className={`${OPTION} px-1 py-1 align-top`}>
        <StockCell
          partName={partName}
          selection={inputs.stock}
          fallback={inputs.stockFallback}
          stocks={stocks}
          disabled={disabled}
          onChange={(selection) => update(indexes, (each) => chooseStock(each, selection))}
        />
      </td>
      <td className={`${OPTION} px-1 py-1 align-top`}>
        <RuleSetsCell
          partName={partName}
          ids={inputs.dfmRuleSetIds}
          ruleSets={ruleSets}
          disabled={disabled}
          onChange={(ids) => update(indexes, (each) => chooseDfmRuleSets(each, ids))}
        />
      </td>
      <td className={`${OPTION} px-1 py-1 align-top`}>
        <EstimateProfileCell
          partName={partName}
          profiles={estimateProfiles}
          value={inputs.estimateProfileId}
          disabled={disabled}
          onChoose={(estimateProfileId) =>
            updateRows(indexes, (row) => ({ ...row, estimateProfileId }))
          }
        />
      </td>
    </>
  )

  return (
    <div className="overflow-x-auto rounded-md border border-gray-100 dark:border-zinc-800">
      <table className="w-full table-auto text-sm">
        <thead>
          <tr className="border-b border-gray-100 text-left text-xs text-gray-300 dark:border-zinc-800 dark:text-zinc-400">
            <th className="w-full px-3 py-2 font-medium">Part</th>
            <th className={`${OPTION} px-3 py-2 font-medium`}>
              <Tooltip tip="Fills material, machine, crib, stock and rules; each part can still change them">
                <span>Process</span>
              </Tooltip>
            </th>
            <th className={`${OPTION} px-3 py-2 font-medium`}>Material</th>
            <th className={`${OPTION} px-3 py-2 font-medium`}>Machine</th>
            <th className={`${OPTION} px-3 py-2 font-medium`}>Tool crib</th>
            <th className={`${OPTION} px-3 py-2 font-medium`}>Stock</th>
            <th className={`${OPTION} px-3 py-2 font-medium`}>Rules</th>
            <th className={`${OPTION} px-3 py-2 font-medium`}>Estimate profile</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b-2 border-info/30 bg-info/5 dark:bg-info/10">
            <th scope="row" className="px-3 py-1.5 text-left align-top">
              <span className="flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-info">
                <StackIcon weight="bold" className="size-3.5 shrink-0" aria-hidden />
                All parts
              </span>
            </th>
            {cells(all, 'all parts', {
              processId: sharedProcessId,
              materialId: sharedMaterialId,
              machineProfileId: sharedMachineId,
              toolCrib: sharedCrib,
              stock: sharedStock && stockSelection(sharedStock),
              stockFallback: sharedFallback ?? fallbackStockProfile(stocks.profiles),
              dfmRuleSetIds: sharedRuleSetIds,
              estimateProfileId: sharedEstimateId,
            })}
          </tr>
          {rows.map((row, index) => (
            <tr
              key={`${row.file.name}-${index}`}
              className="border-b border-gray-100 last:border-b-0 dark:border-zinc-800"
            >
              <th
                scope="row"
                // No width of its own: it takes what the options leave, and cuts the name short.
                className="max-w-0 truncate px-3 py-1.5 text-left text-xs font-normal text-gray-600 dark:text-zinc-100"
                title={row.file.name}
              >
                {row.file.name}
              </th>
              {cells([index], row.file.name, {
                ...row.draft.inputs,
                processId: row.draft.inputs.processId ?? '',
                stock: stockSelection(row.draft),
                stockFallback: fallbackOf(row.draft),
                dfmRuleSetIds: row.draft.inputs.dfmRuleSetIds ?? [],
                estimateProfileId: row.estimateProfileId,
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * A cell's face: capped, so a long crib or list of rule sets is cut short rather than widening it.
 * No `min-w-0`: in a dropdown cell's grid it would let the column shrink to a letter or two.
 */
const TRIGGER =
  'flex w-full max-w-40 items-center gap-1 rounded px-2 py-0.5 text-left text-xs leading-5 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 disabled:cursor-default disabled:hover:bg-transparent dark:hover:bg-zinc-800'

/** What a cell's closed face says: the choice's name and a caret. */
const TriggerFace: FC<{ label: string; tone: 'filled' | 'blank' | 'warning'; Icon: Icon }> = ({
  label,
  tone,
  Icon: KindIcon,
}) => (
  <>
    <span className="flex min-w-0 flex-1 items-center gap-1.5">
      <KindIcon className="size-3.5 shrink-0 text-gray-300 dark:text-zinc-400" aria-hidden />
      <span
        className={`min-w-0 truncate ${
          tone === 'filled'
            ? 'text-gray-600 dark:text-zinc-100'
            : tone === 'warning'
              ? 'text-warning-darken dark:text-warning'
              : 'text-gray-300 dark:text-zinc-400'
        }`}
      >
        {label}
      </span>
    </span>
    <CaretDownIcon className="size-3 shrink-0 text-gray-300 dark:text-zinc-400" aria-hidden />
  </>
)

/**
 * A dropdown cell's closed face, named for the part it belongs to. Unseen while open, when the
 * search box lies over it, but still there: a search box is as narrow as the cell lets it be, so
 * the face is what keeps the cell its width.
 */
const CellTrigger: FC<{ label: string; said: string; filled: boolean; Icon: Icon }> = ({
  label,
  said,
  filled,
  Icon,
}) => (
  <Combobox.Trigger
    nativeButton
    render={
      <button
        type="button"
        aria-label={`${said}. Change`}
        title={label}
        className={`${TRIGGER} col-start-1 row-start-1 data-[popup-open]:invisible`}
      />
    }
  >
    <TriggerFace label={label} tone={filled ? 'filled' : 'blank'} Icon={Icon} />
  </Combobox.Trigger>
)

/*
  A cell's list is sized to what it lists rather than to the cell: as wide as its longest line, so
  every choice is read whole (up to the window, less a margin), and tall enough for a dozen choices
  before it scrolls. It is drawn over the page, so it may run past the dialog's edges.
*/
const POPOVER =
  'w-max min-w-[max(var(--anchor-width),16rem)] max-w-[calc(100vw-2rem)] shadow-lg rounded'
const LIST = 'max-h-[min(36rem,70vh)] py-0.5'

/** A choice in a cell's list: its name, and what it is beneath. */
const Choice: FC<{ name: string; detail: string }> = ({ name, detail }) => (
  <span className="block min-w-0 py-1">
    <span className="block text-sm text-gray-600 dark:text-zinc-100">{name}</span>
    <span className="block text-xs font-normal text-gray-300 dark:text-zinc-400">{detail}</span>
  </span>
)

/**
 * A searchable dropdown of one of the workspace's profiles — a material, a machine, an estimate
 * profile.
 */
export const ProfileCell = <Summary extends { id: string; name: string }>({
  kind,
  partName,
  Icon: KindIcon,
  state,
  value,
  mixed,
  describe,
  disabled,
  onChoose,
}: {
  kind: string
  partName: string
  Icon: Icon
  state: ProfilesState<Summary>
  value: Summary | null
  /** Stands for several rows whose choices differ. */
  mixed: boolean
  describe: (profile: Summary) => string
  disabled: boolean
  onChoose: (profile: Summary) => void
}) => {
  const noun = kind.toLowerCase()
  const label = value?.name ?? (mixed ? 'Mixed' : `Choose a ${noun}`)
  return (
    <Combobox<Summary>
      items={state.profiles}
      value={value}
      onValueChange={(profile) => {
        if (profile && profile.id !== value?.id) {
          onChoose(profile)
        }
      }}
      itemToStringLabel={(profile) => profile.name}
      itemToStringValue={(profile) => profile.id}
      isItemEqualToValue={(a, b) => a.id === b.id}
      disabled={disabled || state.loading}
      size="md"
      // The first match is highlighted as you type, so Enter picks it.
      autoHighlight
    >
      <div className="grid">
        <CellTrigger
          label={label}
          said={`${kind} for ${partName}: ${label}`}
          filled={value !== null}
          Icon={KindIcon}
        />
        <Combobox.Input
          className="col-start-1 row-start-1"
          aria-label={`Search ${noun}s for ${partName}`}
          placeholder="Search…"
        />
      </div>
      <Combobox.Popover className={POPOVER}>
        <Combobox.List className={LIST}>
          {(profile: Summary) => (
            <Combobox.Item key={profile.id} value={profile}>
              <Choice name={profile.name} detail={describe(profile)} />
            </Combobox.Item>
          )}
        </Combobox.List>
        <Combobox.Empty>{state.error ?? `No ${noun}s found.`}</Combobox.Empty>
      </Combobox.Popover>
    </Combobox>
  )
}

/**
 * The process a part starts from, or "No process"; shared by uploads and imports. Its list says
 * what each process is made of (`describeProcess`).
 */
export const ProcessCell: FC<{
  partName: string
  processes: ProfilesState<ProcessSummary>
  /** Blank for none; null stands for several rows whose choices differ. */
  value: string | null
  disabled: boolean
  onChoose: (id: string) => void
}> = ({ partName, processes, value, disabled, onChoose }) => {
  const choices = {
    ...processes,
    profiles: [
      { id: '', name: 'No process', detail: 'Start from the values chosen here' },
      ...processes.profiles.map((process) => ({
        id: process.id,
        name: process.name,
        detail: describeProcess(process),
      })),
    ],
  }
  return (
    <ProfileCell
      kind="Process"
      partName={partName}
      Icon={FlowArrowIcon}
      state={choices}
      value={choices.profiles.find((choice) => choice.id === value) ?? null}
      mixed={value === null}
      describe={(choice) => choice.detail}
      disabled={disabled}
      onChoose={(choice) => onChoose(choice.id)}
    />
  )
}

/** The part's own estimate profile, or its quote's; shared by uploads and imports. */
export const EstimateProfileCell: FC<{
  partName: string
  profiles: ProfilesState<EstimateProfileSummary>
  /** Blank follows the quote; null stands for several rows whose choices differ. */
  value: string | null
  disabled: boolean
  onChoose: (id: string) => void
}> = ({ partName, profiles, value, disabled, onChoose }) => {
  const { currency } = useAccountCurrency()
  const choices = {
    ...profiles,
    profiles: [
      { id: '', name: 'Quote’s profile', detail: 'Priced at its quote’s estimate profile' },
      ...profiles.profiles.map((profile) => ({
        id: profile.id,
        name: profile.name,
        detail: ESTIMATE_KIND.describe(profile, currency),
      })),
    ],
  }
  return (
    <ProfileCell
      kind="Estimate profile"
      partName={partName}
      Icon={CalculatorIcon}
      state={choices}
      value={choices.profiles.find((choice) => choice.id === value) ?? null}
      mixed={value === null}
      describe={(choice) => choice.detail}
      disabled={disabled}
      onChoose={(choice) => onChoose(choice.id)}
    />
  )
}

/**
 * A rule set cell: the part's DFM rule sets — or the default it follows — and, opened, the same
 * checkboxes Plan Part shows. Standing for several rows whose sets differ, it says "Mixed" with
 * none ticked; what is ticked there becomes every row's sets.
 */
const RuleSetsCell: FC<{
  partName: string
  /** Null where the cell stands for several rows whose sets differ. */
  ids: Array<string> | null
  ruleSets: PartProfileStates['ruleSets']
  disabled: boolean
  onChange: (ids: Array<string>) => void
}> = ({ partName, ids, ruleSets, disabled, onChange }) => {
  const label =
    ids === null ? 'Mixed' : ruleSets.loading ? 'Rules' : ruleSetsLabel(ruleSets.profiles, ids)
  return (
    <PopoverCell
      kind="Rules"
      partName={partName}
      label={label}
      tone={ids !== null && !ruleSets.loading ? 'filled' : 'blank'}
      Icon={WarningOctagonIcon}
      disabled={disabled || ruleSets.loading}
    >
      <RuleSetChecklist sets={ruleSets} value={ids} disabled={disabled} onChange={onChange} />
    </PopoverCell>
  )
}

/** A cell that opens a control of several fields in a popover — the crib's, the stock's, the rule sets'. */
const PopoverCell: FC<{
  kind: string
  partName: string
  label: string
  tone: 'filled' | 'blank' | 'warning'
  Icon: Icon
  disabled: boolean
  children: ReactNode
}> = ({ kind, partName, label, tone, Icon: KindIcon, disabled, children }) => (
  <FieldPopover
    name={`${kind} for ${partName}`}
    label={label}
    triggerClassName={TRIGGER}
    disabled={disabled}
    face={<TriggerFace label={label} tone={tone} Icon={KindIcon} />}
  >
    {children}
  </FieldPopover>
)

/**
 * A crib cell: the libraries in priority order, and, opened, the same crib control the single-part
 * fields show — every library offered whatever the material, ordered, and removable to none. An
 * empty crib says so in the cell, and the upload refuses it (`missingPartInput`). Standing for
 * several rows whose cribs differ, it says "Mixed" and opens empty; what is chosen there becomes
 * every row's crib.
 */
const CribCell: FC<{
  partName: string
  /** Null where the cell stands for several rows whose cribs differ. */
  crib: ToolCrib | null
  libraries: ProfilesState<ImplicitToolLibrarySummary>
  explicitLibraries: ProfilesState<ExplicitToolLibrarySummary>
  materialFamily: string | null
  disabled: boolean
  onChange: (next: ToolCrib) => void
}> = ({ partName, crib, libraries, explicitLibraries, materialFamily, disabled, onChange }) => {
  const loading = libraries.loading || explicitLibraries.loading
  // Every library in the crib, of either kind, in its order: uploaded ones lead it.
  const names = crib
    ? cribNames(cribView(libraries.profiles, crib, materialFamily, explicitLibraries.profiles))
    : []
  const empty = crib !== null && names.length === 0 && !loading
  const label =
    crib === null
      ? 'Mixed'
      : names.length > 0
        ? names.join(', ')
        : loading
          ? 'Tool crib'
          : 'No tool library'

  return (
    <PopoverCell
      kind="Tool crib"
      partName={partName}
      label={label}
      tone={empty ? 'warning' : names.length > 0 ? 'filled' : 'blank'}
      Icon={WrenchIcon}
      disabled={disabled || loading}
    >
      <ToolCribPicker
        crib={crib ?? []}
        libraries={libraries}
        explicitLibraries={explicitLibraries}
        materialFamily={materialFamily}
        disabled={disabled}
        onChange={onChange}
        partName={partName}
      />
    </PopoverCell>
  )
}

/**
 * A stock cell: the stock profile the part is cut from — `fallback` where it names none, as the
 * server uploads it (`fallbackStockProfile`) — or its fixed cylinder, and, opened, the same stock fields Plan Part shows. No
 * fixed box: that is measured from the part's first folder, which an upload has none of yet.
 * Standing for several rows whose stock differs, it says "Mixed" and opens on `fallback`; what is
 * chosen there becomes every row's stock.
 */
const StockCell: FC<{
  partName: string
  /** Null where the cell stands for several rows whose stock differs. */
  selection: StockSelection | null
  /** What it is uploaded on where it names no stock. */
  fallback: StockProfileSummary | undefined
  stocks: ProfilesState<StockProfileSummary>
  disabled: boolean
  onChange: (next: StockSelection) => void
}> = ({ partName, selection, fallback, stocks, disabled, onChange }) => {
  const profile = selection?.stock
    ? undefined
    : (stocks.profiles.find((stock) => stock.id === selection?.profileId) ?? fallback)
  const label =
    selection === null
      ? 'Mixed'
      : selection.stock
        ? STOCK_LABELS[selection.stock.mode]
        : (profile?.name ?? (stocks.loading ? 'Stock' : 'Flat Bar'))

  return (
    <PopoverCell
      kind="Stock"
      partName={partName}
      label={label}
      tone={selection === null || stocks.loading ? 'blank' : 'filled'}
      Icon={PackageIcon}
      disabled={disabled || stocks.loading}
    >
      <div className="space-y-2">
        <StockInputFields
          fixedBox={false}
          compact
          value={selection ?? { profileId: fallback?.id }}
          disabled={disabled}
          onChange={onChange}
        />
      </div>
    </PopoverCell>
  )
}
