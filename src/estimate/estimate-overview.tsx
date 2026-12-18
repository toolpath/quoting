import { Popover } from '@base-ui/react/popover'
import {
  ArrowCounterClockwiseIcon,
  CaretUpDownIcon,
  EyeIcon,
  WarningDiamondIcon,
} from '@phosphor-icons/react'
import { Combobox, HelpPopover, QuantityInput, Tooltip, cn } from '@toolpath/ui'
import { formatDimensions } from '@toolpath/quoting/units'
import { useState, type ReactNode } from 'react'
import type { EstimateStatePayload } from '../api'
import { useUnits } from '../common/units-context'
import { dropdownProps } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import { money } from '../common/currencies'
import { ruleName, type DfmFlag } from '../common/dfm-flags'
import { RuleMark } from '../common/rule-mark'
import { asStockSize, MACHINING_KEY, MATERIAL_STOCK_KEY, SETUP_CHARGES_KEY } from './adapter'
import { explainHit } from './dfm/dfm-explain'
import { formatDuration } from './duration'
import { FEED_OVERRIDE_HELP, feedPercent, parseFeedOverride } from './feed-override'
import type { ResolvedEstimate } from './types'
import {
  operationsForFlag,
  programRuleGroups,
  type ProgramCatalog,
  type ProgramTarget,
} from './program/catalog'
import { InlineNumber } from './program/inline-number'
import { plural } from '../plan/region-session'

type ProfileChoice = { id: string; name: string }

/** How many rule chips the rail shows before the rest wait behind "+N more". */
const RULE_ROWS = 4

/** A box fills its column, so the two in a column line up; each column is as wide as it needs. */
const BOX = 'h-6 w-full'

/** One fact in the summary card's strip: its name, then what it says. */
const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col items-start gap-1 text-sm">
    <span className="text-xs text-gray-400">{label}</span>
    {children}
  </div>
)

const FactFlyout = ({
  name,
  side = 'bottom',
  className,
  children,
}: {
  className?: string
  name: ReactNode
  /** Where its card opens: the DFM chips', over the model, open away from it. */
  side?: 'bottom' | 'left'
  children: ReactNode
}) => (
  <Popover.Root>
    <Popover.Trigger
      openOnHover
      delay={150}
      closeDelay={200}
      className={cn(
        'flex max-w-full items-center gap-1 rounded-xl bg-gray-50 px-2 py-0.5 text-left text-xs font-medium focus-visible:outline-info dark:bg-zinc-800 [&>svg]:shrink-0',
        className,
      )}
    >
      {name}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner
        side={side}
        sideOffset={side === 'left' ? 12 : 4}
        align="start"
        className="z-50"
      >
        <Popover.Popup
          {...dropdownProps}
          className="max-h-80 w-80 max-w-[90vw] space-y-1 overflow-auto rounded-lg border border-gray-100 bg-white p-2 text-xs shadow-lg dark:border-zinc-800 dark:bg-zinc-900"
        >
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
)

export const EstimateOverview = ({
  estimate,
  payload,
  catalog,
  link,
  profile,
  profiles,
  profilesLoading,
  assemblyQuantity,
  feedOverride,
  readOnly,
  made,
  stale,
  quantity,
  setFeed,
  setProfile,
}: {
  estimate: ResolvedEstimate
  payload: EstimateStatePayload
  catalog: ProgramCatalog
  link: (label: string, target?: ProgramTarget, compact?: boolean) => ReactNode
  profile: ProfileChoice | null
  profiles: Array<ProfileChoice>
  profilesLoading: boolean
  assemblyQuantity: number
  feedOverride: number | null
  readOnly: boolean
  made: boolean
  stale: boolean
  quantity: (value: number) => void
  setFeed: (value: number | null) => void
  setProfile: (value: string) => void
}) => {
  const { units } = useUnits()
  const { settings, totals, lines } = estimate
  const each = totals.quantity > 0 ? totals.extended / totals.quantity : 0
  const machining = lines.find((line) => line.sourceKey === MACHINING_KEY)?.durationSeconds ?? 0
  const stock = lines.find((line) => line.sourceKey === MATERIAL_STOCK_KEY)
  const size = asStockSize(stock?.metadata?.stockSize)
  const outside = [...catalog.tools.values()].filter((tool) => tool.outside)
  const setups = lines.filter((line) => line.parentSourceKey === SETUP_CHARGES_KEY).length
  return (
    <section className="min-w-0 rounded-xl border border-gray-100 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="@container">
        <div className="grid grid-cols-1 gap-x-5 gap-y-3 text-xs @[30rem]:grid-cols-2 @[49rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_9rem_6rem_9.5rem]">
          <div className="row-span-2 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-2">
            <dl className={cn(stale && 'opacity-50')}>
              {made && payload.baseline ? (
                <div>
                  <dt className="text-gray-400">
                    Total · {totals.quantity} {totals.quantity === 1 ? 'part' : 'parts'}
                  </dt>
                  <dd className="break-words text-xl font-bold tabular-nums">
                    {money(totals.extended, settings.currency)}
                  </dd>
                  {totals.quantity > 1 ? (
                    <dd className="text-gray-400">{money(each, settings.currency)} each</dd>
                  ) : null}
                </div>
              ) : null}
            </dl>
            <Fact label="Material">
              <span className="break-words text-sm">{settings.materialName ?? '—'}</span>
            </Fact>
          </div>
          <div className="row-span-2 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-2">
            <dl className={cn(stale && 'opacity-50')}>
              {made && payload.baseline ? (
                <div>
                  <dt className="text-gray-400">Machining</dt>
                  <dd className="break-words text-xl font-bold tabular-nums">
                    {formatDuration(machining * totals.quantity)}
                  </dd>
                  {totals.quantity > 1 ? (
                    <dd className="text-gray-400">{formatDuration(machining)} each</dd>
                  ) : null}
                </div>
              ) : null}
            </dl>
            <Fact label="Stock">
              {size
                ? formatDimensions(
                    size,
                    units,
                    stock?.metadata?.stockShape === 'cylinder' ? 'cylinder' : 'box',
                  )
                : '—'}
            </Fact>
          </div>
          <div className="row-span-2 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-2">
            <div className={cn(stale && 'opacity-50')}>
              <div data-tour="estimate-quantity" className="flex flex-col gap-1">
                <label htmlFor="part-quantity" className="text-gray-400">
                  Quantity
                </label>
                <QuantityInput
                  id="part-quantity"
                  value={assemblyQuantity}
                  onValueChange={quantity}
                  min={1}
                  disabled={readOnly}
                  className={BOX}
                />
              </div>
            </div>
            <Fact label="Program">
              <div className="flex w-full [&>*]:h-6 [&>*]:w-full [&>*]:justify-center">
                {link(`${plural(setups, 'setup')} · ${catalog.operations.length} ops`)}
              </div>
            </Fact>
          </div>
          <div className="row-span-2 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-2">
            <div className={cn(stale && 'opacity-50')}>
              <div>
                <span className="flex items-center gap-1 text-gray-400">
                  Feed override
                  <HelpPopover label="About Feed override" size="sm" popupProps={dropdownProps}>
                    {FEED_OVERRIDE_HELP} <DocsLink place="estimate#feed-override" />
                  </HelpPopover>
                </span>
                <div className="mt-1 flex min-h-6 items-center gap-1">
                  <InlineNumber
                    label="Feed override"
                    value={feedPercent(settings.feedOverride)}
                    parsed={String(Math.round(settings.feedOverride * 1000) / 10)}
                    parse={parseFeedOverride}
                    commit={(value) => setFeed(value ?? null)}
                    edited={feedOverride !== null}
                    readOnly={readOnly}
                    className={cn(BOX, 'min-w-0 flex-1 [&_input]:text-center')}
                  />
                  {feedOverride !== null && !readOnly ? (
                    <Tooltip tip="Reset to profile">
                      <button
                        type="button"
                        aria-label="Reset feed override to profile"
                        className="rounded p-1 text-blue-500"
                        onClick={() => setFeed(null)}
                      >
                        <ArrowCounterClockwiseIcon />
                      </button>
                    </Tooltip>
                  ) : null}
                </div>
              </div>
            </div>
            <Fact label="Tools">
              <div className="flex w-full [&>*]:h-6 [&>*]:w-full [&>*]:justify-center">
                {link(`${catalog.tools.size} tools`, { kind: 'tools' })}
              </div>
            </Fact>
          </div>
          <div className="row-span-2 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-2">
            <div className={cn(stale && 'opacity-50')}>
              <div data-tour="estimate-profile" className="flex w-full flex-col gap-1">
                <span id="part-estimate-profile" className="text-gray-400">
                  Estimate profile
                </span>
                <Combobox<ProfileChoice>
                  items={profiles}
                  value={profile}
                  onValueChange={(choice) => {
                    if (choice) {
                      setProfile(choice.id)
                    }
                  }}
                  itemToStringLabel={(choice) => choice.name}
                  itemToStringValue={(choice) => choice.id}
                  isItemEqualToValue={(a, b) => a.id === b.id}
                  disabled={readOnly || profilesLoading}
                  size="md"
                  variant="secondary"
                >
                  <Combobox.Trigger
                    nativeButton
                    aria-labelledby="part-estimate-profile"
                    className={cn(
                      'flex h-6 w-full items-center gap-2 rounded border border-gray-200 px-2 data-[popup-open]:hidden dark:border-zinc-800',
                      profile?.id && 'font-semibold text-blue-500',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <Combobox.Value placeholder="Choose a profile" />
                    </span>
                    <Combobox.Icon className="ml-auto shrink-0">
                      <CaretUpDownIcon />
                    </Combobox.Icon>
                  </Combobox.Trigger>
                  <Combobox.Input
                    aria-label="Search estimate profiles"
                    placeholder="Search estimate profiles…"
                  />
                  <Combobox.Popover>
                    <Combobox.List>
                      {(choice: ProfileChoice) => (
                        <Combobox.Item key={choice.id} value={choice}>
                          {choice.name}
                        </Combobox.Item>
                      )}
                    </Combobox.List>
                    <Combobox.Empty>No estimate profiles found.</Combobox.Empty>
                  </Combobox.Popover>
                </Combobox>
              </div>
            </div>
            {outside.length > 0 ? (
              <Fact label="Tool library">
                <FactFlyout
                  className={cn(
                    BOX,
                    'justify-center rounded border border-gray-100 bg-transparent dark:border-zinc-800 dark:bg-transparent',
                  )}
                  name={
                    <>
                      <WarningDiamondIcon className="text-orange-500" />
                      {outside.length} outside library
                    </>
                  }
                >
                  {link('View outside tools in program', {
                    kind: 'operations',
                    tab: 'tools',
                    keys: outside.flatMap((tool) => tool.operations.map((op) => op.sourceKey)),
                  })}
                  {outside.map((tool) => (
                    <div key={tool.key} className="flex justify-between gap-2">
                      <span className="truncate">{tool.name}</span>
                      {link(`View ${tool.name} in program`, { kind: 'tool', key: tool.key }, true)}
                    </div>
                  ))}
                </FactFlyout>
              </Fact>
            ) : (
              <div />
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * The model beside the estimate, with what is wrong with it in its upper left: the DFM chips, each
 * isolating its faces on the model and opening its flyout leftward, over the estimate, so the part
 * it is about stays in sight.
 */
export const EstimateRail = ({
  payload,
  catalog,
  flags,
  thumbnail,
  caption,
  link,
  isolate,
  isolated,
  canIsolate,
  recheck,
  notMachined,
  className,
}: {
  payload: EstimateStatePayload
  catalog: ProgramCatalog
  flags: ReadonlyArray<DfmFlag>
  thumbnail: ReactNode
  /** What the model is showing, when it is one folder's paths. */
  caption: ReactNode
  link: (label: string, target?: ProgramTarget, compact?: boolean) => ReactNode
  isolate: (key: string, tags: Array<string>) => void
  isolated: string | null
  canIsolate: (tags: Array<string>) => boolean
  recheck: ReactNode
  notMachined: ReactNode
  className?: string
}) => {
  const { units } = useUnits()
  const [expanded, setExpanded] = useState(false)
  const rules = programRuleGroups(flags)
  /** What the check lists as not machined; undefined where it has no list, or never ran. */
  const uncovered = payload.dfm?.coverage?.notMachined?.length
  const eye = (key: string, tags: Array<string>, label = 'Isolate') => (
    <Tooltip tip={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={isolated === key}
        className="rounded p-1 hover:bg-gray-100 dark:hover:bg-zinc-800"
        onClick={() => isolate(key, tags)}
      >
        <EyeIcon weight={isolated === key ? 'fill' : 'regular'} />
      </button>
    </Tooltip>
  )
  return (
    <aside
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-xl border border-gray-100 bg-white dark:border-zinc-800 dark:bg-zinc-900',
        className,
      )}
    >
      <div className="relative min-h-56 flex-1">
        <div className="absolute inset-0">{thumbnail}</div>
        <div
          className={cn(
            'absolute left-2 top-2 flex max-w-[calc(100%-5rem)] flex-col items-start gap-1 text-sm',
            expanded && 'max-h-[70%] overflow-auto',
          )}
        >
          {uncovered === undefined ? null : (
            <FactFlyout
              side="left"
              name={
                <>
                  <WarningDiamondIcon className="text-danger" />
                  {uncovered} not machined
                </>
              }
            >
              <div className="flex items-center justify-between">
                <strong>Not machined</strong>
                {uncovered > 0 ? eye('not-machined', []) : null}
              </div>
              {notMachined}
            </FactFlyout>
          )}
          {(expanded ? rules : rules.slice(0, RULE_ROWS)).map((rows) => {
            const { hit } = rows[0]!
            const key = `${hit.rule.setId}:${hit.rule.id}:${hit.metric}`
            const tags = [...new Set(rows.flatMap(({ flag }) => flag.tags))]
            return (
              <FactFlyout
                key={key}
                side="left"
                name={
                  <>
                    <RuleMark color={hit.rule.color} />
                    {rows.length} {ruleName(hit, units)}
                  </>
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <strong>{ruleName(hit, units)}</strong>
                  {canIsolate(tags) ? eye(key, tags) : null}
                </div>
                {rows.map(({ flag, hit }) => {
                  const operations = operationsForFlag(catalog, flag)
                  // A pass names its operation; one the program doesn't hold still has its features
                  // to show, as every other flag does.
                  const target: ProgramTarget =
                    flag.actionId && operations[0]
                      ? { kind: 'operation', key: operations[0].sourceKey }
                      : {
                          kind: 'operations',
                          keys: operations.map((op) => op.sourceKey),
                          tags: flag.tags,
                        }
                  return (
                    <div
                      key={flag.key}
                      className="flex items-center gap-1.5 border-t border-gray-100 py-1 dark:border-zinc-800"
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        aria-pressed={isolated === flag.key}
                        disabled={!canIsolate(flag.tags)}
                        onClick={() => isolate(flag.key, flag.tags)}
                      >
                        <strong>{flag.label}</strong>
                        <br />
                        {explainHit(hit, units)}
                      </button>
                      {link(`Inspect ${flag.label} in program`, target, true)}
                    </div>
                  )
                })}
              </FactFlyout>
            )
          })}
          {rules.length > RULE_ROWS ? (
            <button
              type="button"
              className="px-1 text-xs text-info"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? 'Less' : `+${rules.length - RULE_ROWS} more`}
            </button>
          ) : null}
          <div className="rounded-lg bg-white/90 empty:hidden dark:bg-zinc-900/90">{recheck}</div>
        </div>
        <div className="pointer-events-none absolute inset-x-2 bottom-2 flex">
          <div className="pointer-events-auto">{caption}</div>
        </div>
      </div>
    </aside>
  )
}
