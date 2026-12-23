import {
  ArrowCounterClockwiseIcon,
  ArrowRightIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  type Icon,
  MinusCircleIcon,
  PencilSimpleIcon,
  PlusCircleIcon,
  PlusIcon,
  WarningIcon,
  XIcon,
} from '@phosphor-icons/react'
import { Button, cn, HelpPopover, IconButton, Menu, Toggle, Tooltip } from '@toolpath/ui'
import {
  useEffect,
  useMemo,
  useState,
  type FC,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react'
import type { TapPoint } from '@toolpath/viewer'
import { Analyzing } from '../common/analyzing'
import { Note } from '../common/note'
import { DocsLink } from '../docs/docs-link'
import { useUnits } from '../common/units-context'
import {
  ClickTarget,
  DirectionRows,
  type SectionTarget,
  FlipButton,
  FolderDot,
  GLASS,
  TiltStatus,
  type TiltState,
} from './folder-details'
import {
  ThreadFields,
  ThreadPicker,
  ThreadWarning,
  type ThreadActions,
  type ThreadView,
} from './threads'
import {
  isOverlap,
  isSelectionMode,
  plural,
  splitTip,
  type ConfirmEffects,
  type Footer,
  type Overlap,
  type OverlapLine,
  type PinToItem,
  type SelectionMode,
  type Split,
} from './region-session'

/*
  Plan Part's right column, one box at a time (D-28): the prompt, the
  feature box, the part's details, a folder card, a tray box, a Z axis being picked. Each box that stages ends with one
  footer, Discard and Confirm named for its action (D-32). What it means is `region-session.ts`.
*/

const LABEL = 'text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-zinc-500'

/** A box's ✕. */
const CloseButton: FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <Tooltip tip={label}>
    <IconButton aria-label={label} variant="muted" size="lg" onClick={onClick}>
      <XIcon weight="bold" />
    </IconButton>
  </Tooltip>
)

/**
 * A card's header: its level's icon, in its colour where it has one, its name, what it is ("Setup · 2
 * frames"), and its ✕.
 */
export const CardHeader: FC<{
  name: string
  icon: Icon
  subtitle?: string | undefined
  color: string | undefined
  closeLabel: string
  onClose: () => void
  /** A frame's: back to its setup's card, named. */
  back?: { label: string; onBack: () => void } | undefined
}> = ({ name, icon: LevelIcon, subtitle, color, closeLabel, onClose, back }) => (
  <header className="flex flex-col gap-2 p-3">
    {back ? (
      <Button variant="muted" size="sm" className="self-start" onClick={back.onBack}>
        <span className="flex items-center gap-1 whitespace-nowrap">
          <CaretLeftIcon aria-hidden weight="bold" />
          {back.label}
        </span>
      </Button>
    ) : null}
    <div className="flex items-start gap-2">
      <LevelIcon
        className="mt-0.5 size-5 shrink-0 text-gray-400"
        style={color ? { color } : undefined}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-bold text-gray-600 dark:text-zinc-50">{name}</h2>
        {subtitle ? (
          <p className="truncate text-sm text-gray-400 dark:text-zinc-400">{subtitle}</p>
        ) : null}
      </div>
      <CloseButton label={closeLabel} onClick={onClose} />
    </div>
  </header>
)

/** A staging box: teal, or the attention colour for a moment with "Confirm or Discard first." (D-34). */
export const StagingBox: FC<{
  nudging: boolean
  label: string
  /** Its name as a tour's anchor (`data-tour`). */
  tour?: string | undefined
  /** In a card's section (`ClickTarget`), whose outline is its own: unboxed, but nudging. */
  inSection?: boolean | undefined
  children: ReactNode
}> = ({ nudging, label, tour, inSection = false, children }) => (
  <div
    role="group"
    aria-label={label}
    data-tour={tour}
    data-nudging={nudging || undefined}
    className={cn(
      'flex flex-col gap-2 text-sm',
      inSection
        ? cn('mt-1', nudging && 'rounded-lg border-2 border-attention p-2')
        : cn(
            'mx-3 mb-3 rounded-lg p-3',
            nudging ? 'border-2 border-attention' : 'border border-info/60',
          ),
    )}
  >
    {nudging ? (
      <Note kind="attention" className="font-semibold">
        Confirm or Discard first.
      </Note>
    ) : null}
    {children}
  </div>
)

/**
 * A staged row's or chip's mark where Confirm cuts a feature it takes regions from into several
 * (D-82): what splits, on hover.
 */
const SplitMark: FC<{ splits: ReadonlyArray<Split>; regions: ReadonlyArray<number> }> = ({
  splits,
  regions,
}) => {
  const tip = splitTip(splits, regions)
  return tip ? (
    <Tooltip tip={tip}>
      <span className="flex shrink-0 cursor-default">
        <WarningIcon
          weight="fill"
          role="img"
          aria-label={tip}
          className="size-3.5 text-attention"
        />
      </span>
    </Tooltip>
  ) : null
}

/**
 * Chips of regions, each lit on the part while the pointer is on it; ignored ones struck through,
 * and one whose feature Confirm splits marked (`SplitMark`).
 */
export const RegionChips: FC<{
  regions: ReadonlyArray<number>
  struck?: ReadonlyArray<number> | undefined
  splits?: ReadonlyArray<Split> | undefined
  onLight: (regions: Array<number>) => void
}> = ({ regions, struck = [], splits = [], onLight }) => (
  <Tooltip tip={regions.length > 0 ? 'Point at a region to light it on the part.' : null}>
    <ul aria-label="Selected regions" className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
      {regions.map((region) => (
        <li
          key={region}
          className={cn(
            'flex cursor-default rounded border border-info/40 bg-white tabular-nums text-gray-700 dark:bg-zinc-900 dark:text-zinc-200',
            struck.includes(region) && 'text-gray-400 line-through dark:text-zinc-500',
          )}
        >
          {/* Lit while the pointer is on it: hover only, the list item keeping its role. */}
          <span
            onMouseEnter={() => onLight([region])}
            onMouseLeave={() => onLight([])}
            className="flex items-center gap-1 px-1.5 py-0.5"
          >
            Region {region}
            <SplitMark splits={splits} regions={[region]} />
          </span>
        </li>
      ))}
    </ul>
  </Tooltip>
)

/** What a click on the part does to a selection, drawing a feature (Create/Edit, Editing) or not. */
const DRAWING_TIP =
  'Click a region on the part to add it and the regions between it and the selection, or to drop it. Alt-click takes the region alone; Shift-click takes its feature.'
const TRAY_TIP = 'Click a region on the part to add or drop it; Shift-click takes its feature.'

/**
 * How many regions are selected, its tooltip how a click on the part changes that: drawing a
 * feature, a click also takes the regions between.
 */
const SelectedCount: FC<{
  regions: ReadonlyArray<number>
  drawing?: boolean | undefined
}> = ({ regions, drawing = false }) => (
  <Tooltip tip={drawing ? DRAWING_TIP : TRAY_TIP}>
    <span className="text-gray dark:text-zinc-300">
      {regions.length > 0
        ? `${plural(regions.length, 'region')} selected`
        : 'No regions selected yet.'}
    </span>
  </Tooltip>
)

/** A box's footer row, at its foot. */
const FOOTER =
  'flex shrink-0 items-center justify-between gap-2 border-t border-gray-100 px-3 py-3 dark:border-zinc-800'

/** The one footer of a box that stages (D-32). */
export const BoxFooter: FC<{ footer: Footer; onDiscard: () => void; onConfirm: () => void }> = ({
  footer,
  onDiscard,
  onConfirm,
}) => (
  // Each button wrapped: a disabled one fires no pointer events for its tooltip to open on.
  <div className={FOOTER}>
    <Tooltip
      tip={
        (footer.discard ?? footer.live)
          ? 'Drop what is staged here; the plan stays as it was.'
          : 'Nothing is staged.'
      }
    >
      <span>
        <Button variant="secondary" disabled={!(footer.discard ?? footer.live)} onClick={onDiscard}>
          Discard
        </Button>
      </span>
    </Tooltip>
    <Tooltip tip={footer.tip}>
      <span>
        <Button variant="success" disabled={!footer.live} onClick={onConfirm}>
          {footer.label}
        </Button>
      </span>
    </Tooltip>
  </div>
)

/** With nothing open: Inspect's prompt; `headingRef`, its heading, for focus to go to. */
export const PromptBox: FC<{ headingRef?: Ref<HTMLHeadingElement> }> = ({ headingRef }) => (
  <section aria-label="Feature" className={cn(GLASS, 'flex-none p-3')}>
    <h2
      ref={headingRef}
      tabIndex={-1}
      className="rounded-sm text-base font-bold text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-50"
    >
      Feature
    </h2>
    <p className="mt-1.5 text-sm text-gray-500 dark:text-zinc-400">
      Click the part or a row to see a feature.
    </p>
  </section>
)

/** The feature box: its actions act at once (D-19). */
export interface FeatureBoxView {
  back: string | null
  title: string
  status: string
  /** `key` names the folder and the feature in it: a folder's name can be another's too. */
  pencils: ReadonlyArray<{ key: string; label: string; color: string; onEdit: () => void }>
  /** Null on a locked plan: no actions, and `locked` says why. */
  actions: {
    pinTo: ReadonlyArray<PinToItem>
    onPin: (item: Extract<PinToItem, { kind: 'folder' }>) => void
    pinColor: (folderId: string) => string
    leaveOpenDisabled: boolean
    onLeaveOpen: () => void
    ignoreLabel: 'Ignore' | 'Unignore'
    onIgnore: () => void
  } | null
  locked: string | null
  featureType: string
  readFrom: string
  regions: ReadonlyArray<number>
  /**
   * A hole: how many holes its group holds and the group's pencil (null for a group of one, or a
   * locked plan), and — taken out of its group by hand — where from and Add back. Null for any other
   * feature.
   */
  holes: {
    count: number
    onEditGroup: (() => void) | null
    split: { from: string; onAddBack: (() => void) | null } | null
  } | null
  /** A hole's thread, for every hole of its group (D-10, D-18); null for any other feature. */
  thread: { view: ThreadView; actions: ThreadActions } | null
}

export const FeatureBox: FC<{
  view: FeatureBoxView
  onBack: () => void
  onLight: (regions: Array<number>) => void
}> = ({ view, onBack, onLight }) => {
  const { units } = useUnits()
  const { actions } = view
  return (
    <section aria-label="Feature" className={GLASS}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <header className="flex items-start gap-2 p-3 pb-2">
          <div className="min-w-0 flex-1">
            {view.back ? (
              <span className="mb-1.5 flex">
                <Button variant="muted" size="sm" onClick={onBack}>
                  {view.back}
                </Button>
              </span>
            ) : null}
            <div className="flex items-center gap-0.5">
              {/* A hole group's name is long: it wraps, never cut short. */}
              <h2 className="min-w-0 break-words text-base font-bold text-gray-600 dark:text-zinc-50">
                {view.title}
              </h2>
              {view.pencils.map((pencil) => (
                <span key={pencil.key} className="relative inline-flex">
                  <Tooltip tip={pencil.label}>
                    <IconButton
                      aria-label={pencil.label}
                      variant="muted"
                      size="sm"
                      onClick={pencil.onEdit}
                    >
                      <PencilSimpleIcon />
                    </IconButton>
                  </Tooltip>
                  <span
                    aria-hidden
                    className="pointer-events-none absolute bottom-0.5 right-0.5 size-1.5 rounded-full"
                    style={{ backgroundColor: pencil.color }}
                  />
                </span>
              ))}
            </div>
          </div>
          <CloseButton label="Close feature" onClick={onBack} />
        </header>
        <div className="flex flex-col gap-2 px-3 pb-3">
          <span className={LABEL}>Plan</span>
          <p className="text-sm font-medium text-gray-700 dark:text-zinc-100">{view.status}</p>
          {actions ? (
            <div className="flex flex-wrap gap-1.5">
              <Menu>
                <Tooltip tip="Pin it to a frame facing its direction, taking it from other frames.">
                  <Menu.Trigger
                    nativeButton
                    render={
                      <Button variant="secondary" className="flex items-center gap-1">
                        <span>Pin to…</span>
                        <CaretDownIcon className="size-3" aria-hidden />
                      </Button>
                    }
                  />
                </Tooltip>
                <Menu.Popover className="min-w-64">
                  {actions.pinTo.map((item) =>
                    item.kind === 'folder' ? (
                      <Menu.Item key={item.folderId} onClick={() => actions.onPin(item)}>
                        <span className="flex w-full items-center gap-2">
                          <span
                            aria-hidden
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: actions.pinColor(item.folderId) }}
                          />
                          {item.label}
                          <span className="ml-auto text-gray-400">{item.sub}</span>
                        </span>
                      </Menu.Item>
                    ) : (
                      <Menu.Item key={`none:${item.label}`} disabled>
                        <span className="flex w-full items-center gap-2">
                          {item.label}
                          <span className="ml-auto text-gray-400">{item.sub}</span>
                        </span>
                      </Menu.Item>
                    ),
                  )}
                </Menu.Popover>
              </Menu>
              <Tooltip
                tip={
                  actions.leaveOpenDisabled
                    ? 'Left to Toolpath already'
                    : 'Take it out of every frame and Ignore, leaving it to Toolpath.'
                }
              >
                {/* Wrapped: a disabled button fires no pointer events for the tooltip to open on. */}
                <span className="inline-flex">
                  <Button
                    variant="secondary"
                    disabled={actions.leaveOpenDisabled}
                    onClick={actions.onLeaveOpen}
                  >
                    Leave to Toolpath
                  </Button>
                </span>
              </Tooltip>
              <Tooltip
                tip={
                  actions.ignoreLabel === 'Ignore'
                    ? 'Mark it already at its final surface, so no setup cuts it.'
                    : 'Stop ignoring it, leaving it to Toolpath.'
                }
              >
                <Button variant="secondary" onClick={actions.onIgnore}>
                  {actions.ignoreLabel}
                </Button>
              </Tooltip>
            </div>
          ) : null}
          {view.locked ? (
            <p className="text-sm text-gray dark:text-zinc-300">{view.locked}</p>
          ) : null}
        </div>
        <dl className="grid grid-cols-2 gap-y-1.5 border-t border-gray-100 px-3 py-3 text-sm dark:border-zinc-800">
          <dt className="text-gray-400">Type</dt>
          <dd className="text-right">{view.featureType}</dd>
          <dt className="text-gray-400">Read from</dt>
          <dd className="text-right">{view.readFrom}</dd>
          <dt className="text-gray-400">Regions</dt>
          <dd className="text-right">
            <span
              className="cursor-default border-b border-dotted border-gray-400"
              onMouseEnter={() => onLight([...view.regions])}
              onMouseLeave={() => onLight([])}
            >
              {plural(view.regions.length, 'region')}
            </span>
          </dd>
        </dl>
        {view.thread ? (
          <div className="flex flex-col gap-2 border-t border-gray-100 px-3 py-3 text-sm dark:border-zinc-800">
            <div className="flex items-center gap-2">
              <span className="w-16 shrink-0 text-gray-400">Thread</span>
              <span className="min-w-0 flex-1">
                <ThreadPicker
                  view={view.thread.view}
                  actions={view.thread.actions}
                  label={view.title}
                />
              </span>
              <ThreadWarning view={view.thread.view} />
            </div>
            <ThreadFields view={view.thread.view} actions={view.thread.actions} units={units} />
          </div>
        ) : null}
        {view.holes && view.holes.count > 1 ? (
          <div className="flex items-center gap-2 border-t border-gray-100 px-3 py-2.5 text-sm dark:border-zinc-800">
            <span className="flex-1 text-gray-400">{plural(view.holes.count, 'hole')}</span>
            {view.holes.onEditGroup ? (
              <Tooltip tip="Edit the group: take holes out of it.">
                <IconButton
                  aria-label="Edit group"
                  variant="muted"
                  size="sm"
                  onClick={view.holes.onEditGroup}
                >
                  <PencilSimpleIcon />
                </IconButton>
              </Tooltip>
            ) : null}
          </div>
        ) : null}
        {view.holes?.split ? (
          <div className="flex flex-col gap-1.5 border-t border-gray-100 px-3 py-3 text-sm dark:border-zinc-800">
            <span className="text-gray-400">{view.holes.split.from}</span>
            {view.holes.split.onAddBack ? (
              <span className="flex">
                <Button variant="secondary" onClick={view.holes.split.onAddBack}>
                  Add back to group
                </Button>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}

/** A group's holes as they are staged in its edit (D-21): those staged out struck through. */
export interface GroupChipsView {
  title: string
  holes: ReadonlyArray<{ tag: string; label: string; regions: ReadonlyArray<number>; out: boolean }>
  onToggle: (regions: ReadonlyArray<number>) => void
}

/** A hole group's edit in a box of its own. */
export interface GroupEditView extends GroupChipsView {
  nudging: boolean
  footer: Footer
  onDiscard: () => void
  onConfirm: () => void
}

/**
 * A hole group's edit as staged: its holes as chips, lit on the part from the pointer, a click on
 * one — or on the hole on the part — staging it out or back. In its own box, or in the card of the
 * setup it is edited in.
 */
const GroupChips: FC<{
  group: GroupChipsView
  nudging: boolean
  onLight: (regions: Array<number>) => void
}> = ({ group, nudging, onLight }) => {
  const out = group.holes.filter((hole) => hole.out).length
  return (
    <StagingBox nudging={nudging} label="Editing">
      {/* As written, not uppercased: a hole's size carries units, "mm" not "MM". */}
      <span className={cn(LABEL, 'normal-case break-words text-gray-700 dark:text-zinc-200')}>
        Editing {group.title}
      </span>
      <span className="text-gray dark:text-zinc-300">
        {out > 0 ? `${plural(out, 'hole')} to take out` : 'No holes taken out yet.'}
      </span>
      <ul
        aria-label="Holes in this group"
        className="flex max-h-32 flex-wrap gap-1 overflow-y-auto"
      >
        {group.holes.map((hole) => (
          <li key={hole.tag}>
            <button
              type="button"
              aria-pressed={hole.out}
              onClick={() => group.onToggle(hole.regions)}
              onMouseEnter={() => onLight([...hole.regions])}
              onMouseLeave={() => onLight([])}
              className={cn(
                'rounded border border-info/40 bg-white px-1.5 py-0.5 tabular-nums text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:bg-zinc-900 dark:text-zinc-200',
                hole.out && 'text-gray-400 line-through dark:text-zinc-500',
              )}
            >
              {hole.label}
            </button>
          </li>
        ))}
      </ul>
    </StagingBox>
  )
}

/** A hole group pinned nowhere: its edit in a box of its own, laid out as a feature's edit is. */
export const GroupEditBox: FC<{
  view: GroupEditView
  onLight: (regions: Array<number>) => void
}> = ({ view, onLight }) => (
  <section aria-label="Editing hole group" className={GLASS}>
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="flex items-start gap-2 p-3 pb-2">
        <h2 className="min-w-0 flex-1 break-words text-base font-bold text-gray-600 dark:text-zinc-50">
          {view.title}
        </h2>
        <CloseButton label="Discard the edit" onClick={view.onDiscard} />
      </header>
      <GroupChips group={view} nudging={view.nudging} onLight={onLight} />
    </div>
    <BoxFooter footer={view.footer} onDiscard={view.onDiscard} onConfirm={view.onConfirm} />
  </section>
)

/** An overlap On overlap lists, with the colour of the folder it comes from. */
type ColoredOverlap = OverlapLine & { color: string }

/** What the folder card's staging box shows. */
export type FolderStaging =
  /** A hole group of the setup's, edited from its pencil (D-21). */
  | ({ kind: 'group' } & GroupChipsView)
  | {
      kind: 'editing'
      label: string
      regions: ReadonlyArray<number>
      effects: ConfirmEffects
    }
  | {
      kind: 'adopt'
      rows: ReadonlyArray<{
        key: string
        label: string
        op: 'add' | 'remove'
        regions: Array<number>
      }>
      effects: ConfirmEffects
      overlaps: ReadonlyArray<ColoredOverlap>
      miss: string | null
      /**
       * A 3+2 setup's: the features of the directions its machine tilts to, on their way
       * (`analyzing`) or failed, with the last refusal and Retry; absent once they are in.
       */
      tilt?: TiltState | undefined
    }
  | {
      kind: 'create'
      regions: ReadonlyArray<number>
      effects: ConfirmEffects
      overlaps: ReadonlyArray<ColoredOverlap>
    }

const KEEP_BOTH_TIP = 'Other setups keep these regions too, so both cut them.'
const TAKE_OVER_TIP = "Other setups' features give up these regions."

/**
 * What Confirm also does (D-41), each a note: one per feature it takes from that On overlap doesn't
 * list; what Toolpath may make of the feature it makes (D-82); and the regions that stop being
 * ignored. A feature that splits is marked on what splits it instead (`SplitMark`).
 */
const EffectNotes: FC<{ effects: ConfirmEffects }> = ({ effects }) => (
  <>
    {effects.taken.map((line, index) => (
      <Note key={`${index}|${line}`} kind="attention">
        {line}
      </Note>
    ))}
    {effects.made ? <Note kind="attention">{effects.made}</Note> : null}
    {effects.unignored ? <Note kind="attention">{effects.unignored}</Note> : null}
  </>
)

/**
 * On overlap (D-3, D-36): one small line under the list, one setting for the page. Its overlaps,
 * line by line, open beneath it, always from › to: the feature in another folder, in its colour,
 * and what is added here, in this folder's (`color`).
 */
const OnOverlap: FC<{
  setting: Overlap
  onChange: (next: Overlap) => void
  lines: ReadonlyArray<ColoredOverlap>
  color: string | undefined
}> = ({ setting, onChange, lines, color }) => {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-1 text-xs">
      <div className="flex items-center gap-2">
        <span className="text-gray-500 dark:text-zinc-400">On overlap</span>
        {/* Help only shows: an idle section lets its button and popup through (`ClickTarget`). */}
        <span data-own-click className="inline-flex">
          <HelpPopover label="About On overlap" size="sm" popupProps={{ 'data-own-click': true }}>
            Where a region is already in another setup’s feature, Take over moves it here and Keep
            both leaves it there too, so both setups cut it.{' '}
            <DocsLink place="plan-part#on-overlap" />
          </HelpPopover>
        </span>
        <Toggle
          aria-label="On overlap"
          size="sm"
          value={setting}
          onValueChange={(next) => {
            if (isOverlap(next)) {
              onChange(next)
            }
          }}
        >
          {/* The tip inside each item: the kit's toggle counts only its own items as children. */}
          <Toggle.Item value="takeOver">
            <Tooltip tip={TAKE_OVER_TIP}>
              <span>Take over</span>
            </Tooltip>
          </Toggle.Item>
          <Toggle.Item value="keepBoth">
            <Tooltip tip={KEEP_BOTH_TIP}>
              <span>Keep both</span>
            </Tooltip>
          </Toggle.Item>
        </Toggle>
        {lines.length > 0 ? (
          <Button
            variant="muted"
            size="sm"
            className="ml-auto"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <span className="flex items-center gap-0.5">
              {open ? <CaretDownIcon aria-hidden /> : <CaretRightIcon aria-hidden />}
              {plural(lines.length, 'overlap')}
            </span>
          </Button>
        ) : null}
      </div>
      {open && lines.length > 0 ? (
        <ul aria-label="Overlaps" className="flex flex-col gap-0.5">
          {lines.map((line) => (
            <li
              key={line.key}
              className="flex min-w-0 items-center gap-1.5 text-gray-600 dark:text-zinc-300"
            >
              <FolderDot color={line.color} />
              <span className="min-w-0 truncate">
                {line.feature}{' '}
                <span className="text-gray-400 dark:text-zinc-500">({line.folder})</span>
              </span>
              <span aria-hidden className="shrink-0 text-gray-400 dark:text-zinc-500">
                ›
              </span>
              <span className="sr-only"> to </span>
              <FolderDot color={color} />
              <span className="min-w-0 truncate">{line.added}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** A 3+2 setup card's Add frames: its frames, those staged, and setups it can take in. */
export interface AddFramesView {
  tilt?: TiltState | undefined
  /** The frames it has, each with Edit and Remove; one listed to go struck through. */
  existing: ReadonlyArray<{
    key: string
    /** "Frame 1". */
    name: string
    /** "3 features". */
    detail: string
    color: string | undefined
    dropping: boolean
    /** Its line standing out on the part. */
    shown: boolean
  }>
  /** The frames staged, in order, each with what comes into it. */
  rows: ReadonlyArray<{
    key: string
    /** "Frame 3": its name once added. */
    name: string
    /** What it was staged from: "Region 31", "19 features from Setup 1". */
    from: string
    /** A setup moved in, its features with it: Edit (pencil), as a frame it has; else Add features. */
    moved: boolean
    /** Its line's colour on the part. */
    color: string | undefined
    /** Its line standing out on the part. */
    shown: boolean
  }>
  /** A face clicked that a setup already faces: move that setup in, or a new frame. */
  prompt: { setupName: string; onMove: () => void; onFrame: () => void } | null
  /** Other setups it can reach, each to move in as frames: "−Y · 19 features". */
  setups: ReadonlyArray<{
    id: string
    name: string
    detail: string
    /** Its features painted on the part, in its colour. */
    shown: boolean
  }>
  /** A frame's row clicked, had or listed: its line standing out on the part, or, already, not. */
  onShowFrame: (key: string) => void
  /** A setup's row clicked: its features shown on the part, or, shown already, hidden. */
  onShow: (id: string) => void
  nudging: boolean
  onLight: (regions: Array<number>) => void
  /** A staged frame off the list. */
  onRemove: (key: string) => void
  /** Add features / Edit: the list confirmed, then that frame opened. */
  onOpen: (key: string) => void
  /** A frame it has listed to go, or kept. */
  onDrop: (key: string) => void
  onJoin: (id: string) => void
  footer: Footer
  onDiscard: () => void
  onConfirm: () => void
}

/** A row's name in Add frames, clicked to show it on the part: pressed, shaded. */
const SHOW_ROW =
  'min-w-0 flex-1 truncate rounded px-1 text-left hover:bg-gray-100 dark:hover:bg-zinc-800'
const SHOWN_ROW = 'bg-gray-100 dark:bg-zinc-800'

/**
 * ↑ / ↓ on a row shown on the part: the one before or after it in the same list shown instead, as
 * a click on it would, so the keyboard arrows work while previewing.
 */
const stepShown = (event: KeyboardEvent<HTMLButtonElement>) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
    return
  }
  const group = event.currentTarget.dataset['showGroup'] ?? ''
  const root = event.currentTarget.closest('section') ?? document
  const rows = [...root.querySelectorAll<HTMLButtonElement>(`[data-show-group="${group}"]`)]
  const next = rows[rows.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)]
  event.preventDefault()
  event.stopPropagation()
  if (next) {
    next.focus()
    next.click()
  }
}

/** A 3+2 setup's Frames section's body (`ClickTarget`, labelled Frames). */
const AddFrames: FC<{ view: AddFramesView }> = ({ view }) => (
  <>
    {view.tilt ? <TiltStatus tilt={view.tilt} /> : null}
    <StagingBox nudging={view.nudging} label="Add frames" inSection>
      {view.prompt ? (
        <div role="group" aria-label="Setup faces this way" className="flex flex-col gap-2">
          <Note kind="hint">{view.prompt.setupName} already faces this way.</Note>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={view.prompt.onMove}>
              <span className="flex items-center gap-1 whitespace-nowrap">
                <ArrowRightIcon aria-hidden weight="bold" />
                Move {view.prompt.setupName} to frame
              </span>
            </Button>
            <Button variant="muted" size="sm" onClick={view.prompt.onFrame}>
              <span className="whitespace-nowrap">New frame</span>
            </Button>
          </div>
        </div>
      ) : null}
      {view.existing.length === 0 && view.rows.length === 0 ? (
        <span className="text-gray dark:text-zinc-300">No frames yet.</span>
      ) : null}
      {view.existing.length > 0 ? (
        <ul aria-label="Frames in this setup" className="flex flex-col gap-1">
          {view.existing.map((frame) => (
            <li key={frame.key} data-op={frame.dropping ? 'remove' : undefined}>
              <div className="flex items-center gap-2">
                {frame.dropping ? (
                  <MinusCircleIcon
                    className="size-4 shrink-0 text-gray-400 dark:text-zinc-500"
                    aria-hidden
                  />
                ) : (
                  <span
                    aria-hidden
                    className="mx-1 size-2 shrink-0 rounded-full bg-gray-400"
                    style={frame.color ? { backgroundColor: frame.color } : undefined}
                  />
                )}
                <button
                  type="button"
                  aria-pressed={frame.shown}
                  aria-label={`Show ${frame.name} on the part`}
                  data-preview
                  data-show-group="frames"
                  onKeyDown={stepShown}
                  onClick={() => view.onShowFrame(frame.key)}
                  className={cn(
                    SHOW_ROW,
                    frame.shown && SHOWN_ROW,
                    frame.dropping
                      ? 'text-gray-400 line-through dark:text-zinc-500'
                      : 'text-gray-700 dark:text-zinc-100',
                  )}
                >
                  {frame.dropping ? <span className="sr-only">Remove: </span> : null}
                  <span className="font-semibold">{frame.name}</span>
                  <span className="text-gray-400 dark:text-zinc-400"> · {frame.detail}</span>
                </button>
                {frame.dropping ? null : (
                  <Tooltip tip={`Edit ${frame.name}`}>
                    <IconButton
                      aria-label={`Edit ${frame.name}`}
                      variant="muted"
                      size="sm"
                      onClick={() => view.onOpen(frame.key)}
                    >
                      <PencilSimpleIcon aria-hidden />
                    </IconButton>
                  </Tooltip>
                )}
                <Tooltip tip={frame.dropping ? `Keep ${frame.name}` : `Remove ${frame.name}`}>
                  <IconButton
                    aria-label={frame.dropping ? `Keep ${frame.name}` : `Remove ${frame.name}`}
                    variant="muted"
                    size="sm"
                    onClick={() => view.onDrop(frame.key)}
                  >
                    {frame.dropping ? (
                      <ArrowCounterClockwiseIcon aria-hidden />
                    ) : (
                      <XIcon aria-hidden />
                    )}
                  </IconButton>
                </Tooltip>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {view.rows.length > 0 ? (
        <ul aria-label="Frames to add" className="flex flex-col gap-1">
          {view.rows.map((row) => (
            <li key={row.key} data-op="add">
              {/* One row a frame: its name, what it came from, Add features and ✕. */}
              <div className="flex items-center gap-2">
                <PlusCircleIcon
                  weight="fill"
                  className="size-4 shrink-0 text-info"
                  style={row.color ? { color: row.color } : undefined}
                  aria-hidden
                />
                <button
                  type="button"
                  aria-pressed={row.shown}
                  aria-label={`Show ${row.name} on the part`}
                  data-preview
                  data-show-group="frames"
                  onKeyDown={stepShown}
                  onClick={() => view.onShowFrame(row.key)}
                  className={cn(
                    SHOW_ROW,
                    row.shown && SHOWN_ROW,
                    'text-gray-700 dark:text-zinc-100',
                  )}
                >
                  <span className="sr-only">Add: </span>
                  <span className="font-semibold">{row.name}</span>
                  <span className="text-gray-400 dark:text-zinc-400"> · {row.from}</span>
                </button>
                <Tooltip tip={row.moved ? `Edit ${row.name}` : `Add features to ${row.name}`}>
                  <IconButton
                    aria-label={row.moved ? `Edit ${row.name}` : `Add features to ${row.name}`}
                    variant="muted"
                    size="sm"
                    onClick={() => view.onOpen(row.key)}
                  >
                    {row.moved ? <PencilSimpleIcon aria-hidden /> : <PlusIcon aria-hidden />}
                  </IconButton>
                </Tooltip>
                <Tooltip tip={`Take ${row.name} off the list`}>
                  <IconButton
                    aria-label={`Take ${row.name} off the list`}
                    variant="muted"
                    size="sm"
                    onClick={() => view.onRemove(row.key)}
                  >
                    <XIcon aria-hidden />
                  </IconButton>
                </Tooltip>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </StagingBox>
    {view.setups.length > 0 ? (
      <div className="flex flex-col gap-1.5">
        <span className={LABEL}>Move Setups to Frames</span>
        <ul aria-label="Move Setups to Frames" className="flex flex-col gap-1">
          {view.setups.map((setup) => (
            <li key={setup.id} className="flex items-center gap-2 text-sm">
              <button
                type="button"
                aria-pressed={setup.shown}
                aria-label={`Show ${setup.name} on the part`}
                data-preview
                data-show-group="setups"
                onKeyDown={stepShown}
                onClick={() => view.onShow(setup.id)}
                className={cn(
                  SHOW_ROW,
                  setup.shown && SHOWN_ROW,
                  'text-gray-700 dark:text-zinc-200',
                )}
              >
                {setup.name}
                <span className="font-normal text-gray-400 dark:text-zinc-400">
                  {' '}
                  · {setup.detail}
                </span>
              </button>
              <span className="shrink-0">
                <Button
                  variant="muted"
                  size="sm"
                  aria-label={`Move ${setup.name} to frame`}
                  onClick={() => view.onJoin(setup.id)}
                >
                  <span className="flex items-center gap-1 whitespace-nowrap">
                    <ArrowRightIcon aria-hidden weight="bold" />
                    Move to frame
                  </span>
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </div>
    ) : null}
  </>
)

/** A click in the section below a Z axis being picked: in Frames or Selection Mode, on a Show… or not. */
export interface BackClick {
  frames: boolean
  preview: boolean
}

/**
 * A setup's or a frame's card: its header, its settings (`SetupSettings`, `FrameSettings`), and —
 * where its features are worked on, a setup — Selection Mode, its staging box and footer.
 */
export const FolderCard: FC<{
  name: string
  icon: Icon
  subtitle: string | undefined
  color: string | undefined
  onClose: () => void
  /** A frame's: back to its setup's card. */
  back?: { label: string; onBack: () => void } | undefined
  /** Its settings, at the top. */
  settings: ReactNode
  /**
   * Toolpath analyzing the direction, in its tools' place (D-56): what it says, or null. Its
   * features are what Adopt and Create/Edit work on, so they wait for it.
   */
  analyzing?: string | null | undefined
  /**
   * Toolpath did not analyze the direction and is not analyzing it (D-79): in its tools' place,
   * with the last refusal, and Retry and Delete — each absent where nothing can change.
   */
  failed?:
    | {
        refusal: string | null
        onRetry?: (() => void) | undefined
        onDelete?: (() => void) | undefined
        /** Delete's words: "Delete setup", "Delete frame". */
        deleteLabel: string
      }
    | undefined
  /**
   * A 3+2 setup's: Add frames in place of Selection Mode — a click on the part adds a frame facing
   * the face, with its feature — and how its tilt is read.
   */
  addFrames?: AddFramesView | undefined
  /**
   * Its Z axis being picked again on the part (its section live, `zAxis` of its settings): the
   * section below idle, and the pick's footer in place of its own. A click in that section goes
   * back to it (`onBack`), true where the control clicked may go on to do its own work.
   */
  zPick?:
    | {
        /** Without it, the section below waits for a pick, dimmed. */
        onBack?: ((click: BackClick) => boolean) | undefined
        footer: Footer
        onDiscard: () => void
        onConfirm: () => void
      }
    | undefined
  /** Null for a locked revision: settings only. */
  tools: FolderTools | null
}> = ({
  name,
  icon,
  subtitle,
  color,
  onClose,
  back,
  settings,
  analyzing = null,
  failed,
  addFrames,
  zPick,
  tools,
}) => {
  /** The nudge is the Z axis's while it is picked: said once, there. */
  const stagingNudges = !zPick && tools?.nudging === true
  const onBack = zPick?.onBack
  /** Selection Mode or Frames: live unless the Z axis is picked; pressed then, back to it. */
  const lower: SectionTarget = {
    live: !zPick,
    onActivate:
      onBack &&
      ((at) =>
        onBack({ frames: Boolean(addFrames), preview: Boolean(at?.closest('[data-preview]')) })),
  }
  return (
    <section aria-label={`${name} details`} className={GLASS}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <CardHeader
          name={name}
          icon={icon}
          subtitle={subtitle}
          color={color}
          closeLabel="Close"
          onClose={onClose}
          back={back}
        />
        <div className="px-3 pb-3">{settings}</div>
        {analyzing ? (
          <>
            <div className="mx-3 mb-3 h-px bg-gray-100 dark:bg-zinc-800" />
            <div role="status" className="flex flex-col gap-1.5 px-3 pb-3">
              <Analyzing label={analyzing} detail="its features are on their way" />
            </div>
          </>
        ) : failed ? (
          <>
            <div className="mx-3 mb-3 h-px bg-gray-100 dark:bg-zinc-800" />
            <Note kind="failed" role="status" className="px-3 pb-3">
              <span className="block font-semibold">Toolpath could not analyze this direction</span>
              {/* Where nothing can be done about it — a locked revision — the heading alone. */}
              {failed.onRetry || failed.onDelete ? (
                <span className="block">
                  Nothing can be pinned here until it is analyzed. Retry, or delete it.
                </span>
              ) : null}
              {failed.refusal ? <span className="block">Last try: {failed.refusal}</span> : null}
            </Note>
          </>
        ) : addFrames ? (
          <>
            <div className="mx-3 mb-3 h-px bg-gray-100 dark:bg-zinc-800" />
            <div className="px-3 pb-3">
              <ClickTarget label="Frames" color={color} {...lower}>
                <AddFrames view={addFrames} />
              </ClickTarget>
            </div>
          </>
        ) : tools ? (
          <>
            <div className="mx-3 mb-3 h-px bg-gray-100 dark:bg-zinc-800" />
            {/* Shown while editing too (D-73); leaving the edit by it waits (D-34). */}
            <div data-tour="plan-mode" className="px-3 pb-3">
              <ClickTarget label="Selection Mode" color={color} {...lower}>
                <SelectionModeTools tools={tools} color={color} nudging={stagingNudges} />
              </ClickTarget>
            </div>
          </>
        ) : null}
      </div>
      {zPick ? (
        <BoxFooter footer={zPick.footer} onDiscard={zPick.onDiscard} onConfirm={zPick.onConfirm} />
      ) : failed ? (
        failed.onDelete || failed.onRetry ? (
          <div className={FOOTER}>
            {failed.onDelete ? (
              <Button variant="secondary" onClick={failed.onDelete}>
                {failed.deleteLabel}
              </Button>
            ) : null}
            {failed.onRetry ? (
              <Button variant="secondary" onClick={failed.onRetry}>
                Retry analysis
              </Button>
            ) : null}
          </div>
        ) : null
      ) : addFrames && !analyzing ? (
        <BoxFooter
          footer={addFrames.footer}
          onDiscard={addFrames.onDiscard}
          onConfirm={addFrames.onConfirm}
        />
      ) : tools && !analyzing ? (
        <BoxFooter footer={tools.footer} onDiscard={tools.onDiscard} onConfirm={tools.onConfirm} />
      ) : null}
    </section>
  )
}

/** A setup's card's tools: Selection Mode, its staging box and footer. */
interface FolderTools {
  mode: SelectionMode
  onMode: (mode: SelectionMode) => void
  noprep: boolean
  overlap: Overlap
  onOverlap: (overlap: Overlap) => void
  staging: FolderStaging
  nudging: boolean
  onLight: (regions: Array<number>) => void
  footer: Footer
  onDiscard: () => void
  onConfirm: () => void
}

/**
 * Selection Mode's body: its toggle and the staging box of the mode chosen, or of an edit (D-73).
 * `nudging` is said here unless something else in the card says it.
 */
const SelectionModeTools: FC<{
  tools: FolderTools
  color: string | undefined
  nudging: boolean
}> = ({ tools, color, nudging }) => {
  const { staging } = tools
  return (
    <>
      {/* Off for a part analyzed before region plans: Adopt is all it has. */}
      <Tooltip tip={tools.noprep ? 'Analyze the part again to create or edit features.' : null}>
        <Toggle
          aria-label="Selection mode"
          size="lg"
          className="w-full"
          value={tools.mode}
          onValueChange={(next) => {
            if (isSelectionMode(next)) {
              tools.onMode(next)
            }
          }}
          disabled={tools.noprep}
        >
          <Toggle.Item value="adopt" className="flex-1">
            <Tooltip
              tip={
                tools.noprep ? null : 'Click a feature on the part to pin it here, or to unpin it.'
              }
            >
              <span>Adopt</span>
            </Tooltip>
          </Toggle.Item>
          <Toggle.Item value="create" className="flex-1">
            <Tooltip
              tip={
                tools.noprep
                  ? null
                  : 'Make or edit a feature by region. One feature staged in Adopt comes along.'
              }
            >
              <span>Create/Edit</span>
            </Tooltip>
          </Toggle.Item>
        </Toggle>
      </Tooltip>
      {staging.kind === 'group' ? (
        <GroupChips group={staging} nudging={nudging} onLight={tools.onLight} />
      ) : staging.kind === 'editing' ? (
        <StagingBox nudging={nudging} label="Editing">
          <span className={cn(LABEL, 'normal-case text-gray-700 dark:text-zinc-200')}>
            Editing {staging.label}
          </span>
          <SelectedCount regions={staging.regions} drawing />
          <RegionChips
            regions={staging.regions}
            splits={staging.effects.split}
            onLight={tools.onLight}
          />
          {/* Save always takes over (D-36): no On overlap, what it takes said as it stands. */}
          <EffectNotes effects={staging.effects} />
        </StagingBox>
      ) : staging.kind === 'adopt' ? (
        <StagingBox nudging={nudging} label="Adopt">
          {staging.tilt ? <TiltStatus tilt={staging.tilt} /> : null}
          {staging.rows.length === 0 ? (
            <span className="text-gray dark:text-zinc-300">No features selected yet.</span>
          ) : null}
          {/* What comes in: + in the frame's colour. What goes: − and muted. */}
          <ul
            aria-label="Features to adopt or remove"
            className="flex max-h-32 flex-col gap-0.5 overflow-y-auto"
          >
            {staging.rows.map((row) => (
              <li key={row.key} data-op={row.op}>
                {/* Lit while the pointer is on it: hover only, the list item keeping its role. */}
                <div
                  onMouseEnter={() => tools.onLight(row.regions)}
                  onMouseLeave={() => tools.onLight([])}
                  className="flex cursor-default items-center gap-2"
                >
                  {row.op === 'add' ? (
                    <PlusCircleIcon
                      weight="fill"
                      className="size-4 shrink-0 text-info"
                      style={color ? { color } : undefined}
                      aria-hidden
                    />
                  ) : (
                    <MinusCircleIcon
                      className="size-4 shrink-0 text-gray-400 dark:text-zinc-500"
                      aria-hidden
                    />
                  )}
                  <span
                    className={cn(
                      'min-w-0 truncate',
                      row.op === 'add'
                        ? 'text-gray-700 dark:text-zinc-100'
                        : 'text-gray-400 dark:text-zinc-500',
                    )}
                  >
                    <span className="sr-only">{row.op === 'add' ? 'Add: ' : 'Remove: '}</span>
                    {row.label}
                  </span>
                  <SplitMark splits={staging.effects.split} regions={row.regions} />
                </div>
              </li>
            ))}
          </ul>
          {staging.miss ? <Note kind="hint">{staging.miss}</Note> : null}
          <EffectNotes effects={staging.effects} />
          {/* No On overlap for a part analyzed before region plans (D-39). */}
          {tools.noprep ? null : (
            <OnOverlap
              setting={tools.overlap}
              onChange={tools.onOverlap}
              lines={staging.overlaps}
              color={color}
            />
          )}
        </StagingBox>
      ) : (
        <StagingBox nudging={nudging} label="Create/Edit" tour="plan-staging">
          <SelectedCount regions={staging.regions} drawing />
          <RegionChips
            regions={staging.regions}
            splits={staging.effects.split}
            onLight={tools.onLight}
          />
          <EffectNotes effects={staging.effects} />
          {/* No On overlap for a part analyzed before region plans (D-39). */}
          {tools.noprep ? null : (
            <OnOverlap
              setting={tools.overlap}
              onChange={tools.onOverlap}
              lines={staging.overlaps}
              color={color}
            />
          )}
        </StagingBox>
      )}
    </>
  )
}

/** A tray box: Open or Ignore, selecting by region (D-16). */
export const TrayBox: FC<{
  tray: 'open' | 'ignore'
  onClose: () => void
  /** Why the plan is locked, or null. */
  lockedTip: string | null
  /** Null on a locked plan. */
  staging: {
    regions: ReadonlyArray<number>
    struck: ReadonlyArray<number>
    /** Each feature whose rest Confirm cuts into several (D-85), marked on its chips. */
    split: ReadonlyArray<Split>
    nudging: boolean
    onLight: (regions: Array<number>) => void
    footer: Footer
    onDiscard: () => void
    onConfirm: () => void
  } | null
}> = ({ tray, onClose, lockedTip, staging }) => {
  const title = tray === 'open' ? 'Toolpath Decides' : 'Ignore'
  return (
    <section aria-label={title} className={GLASS}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <header className="flex items-start gap-2 p-3">
          <span
            aria-hidden
            className={cn(
              'mt-0.5 size-4 shrink-0 rounded',
              tray === 'open' ? 'border-[1.5px] border-dashed border-gray-400' : 'bg-slate-500',
            )}
          />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold text-gray-600 dark:text-zinc-50">
              {title}
            </h2>
            <p className="truncate text-sm text-gray-400 dark:text-zinc-400">
              {tray === 'open'
                ? 'No statement: the planner decides'
                : 'Regions already at their final surface'}
            </p>
          </div>
          <CloseButton label="Close" onClick={onClose} />
        </header>
        {staging ? (
          <StagingBox nudging={staging.nudging} label={title}>
            <SelectedCount regions={staging.regions} />
            <RegionChips
              regions={staging.regions}
              struck={staging.struck}
              splits={staging.split}
              onLight={staging.onLight}
            />
          </StagingBox>
        ) : (
          <p className="px-3 pb-3 text-sm text-gray-600 dark:text-zinc-300">{lockedTip}</p>
        )}
      </div>
      {staging ? (
        <BoxFooter
          footer={staging.footer}
          onDiscard={staging.onDiscard}
          onConfirm={staging.onConfirm}
        />
      ) : null}
    </section>
  )
}

/**
 * A Z axis being picked: its row filled from a face clicked on the part, with Flip, and under it
 * what's wrong with the pick (D-48, D-52). In a box of its own (`AimBox`), or in a card's Z axis
 * section, which is outlined while it takes the clicks (`prompt` off).
 */
export const AimRow: FC<{
  /** “Part side facing up”, or “Tool Z” for a frame. */
  rowLabel: string
  /** The direction picked, as a folder names its own; null with nothing picked yet. */
  direction: string | null
  color: string | undefined
  onFlip: () => void
  /** A click on a face with no axis. */
  miss: boolean
  taken: { name: string; onOpen: () => void } | null
  nudging: boolean
  /** Say what to click while nothing is picked. */
  prompt?: boolean | undefined
  /** An axis picked again: the one it has now, shown until a face is picked. */
  current?: string | undefined
}> = ({ rowLabel, direction, color, onFlip, miss, taken, nudging, prompt = false, current }) => (
  <div className="flex flex-col gap-2">
    <div
      data-tour="plan-aim"
      data-nudging={nudging || undefined}
      className={cn('rounded', nudging && 'outline outline-2 outline-orange-500')}
    >
      <DirectionRows
        rows={[
          {
            key: 'z',
            label: rowLabel,
            color: direction || current ? color : undefined,
            direction: direction ?? current ?? 'Click a face',
            action: direction ? <FlipButton onFlip={onFlip} /> : undefined,
          },
        ]}
      />
    </div>
    {nudging ? (
      <Note kind="attention" className="font-semibold">
        Confirm or Discard first.
      </Note>
    ) : null}
    {prompt && !direction && !miss ? (
      <p className="text-sm text-gray-500 dark:text-zinc-400">
        Click a flat face on the part for {rowLabel}, or a hole along its axis.
      </p>
    ) : null}
    {miss ? (
      <p role="status" className="text-sm text-orange-700">
        Pick a flat face or a round one.
      </p>
    ) : null}
    {taken ? (
      // The button beside the live region, not in it: only the sentence is announced.
      <div className="flex items-center gap-2 text-sm text-orange-700">
        <p role="status">{taken.name} already faces this way.</p>
        <Button variant="secondary" size="sm" onClick={taken.onOpen}>
          Open {taken.name}
        </Button>
      </div>
    ) : null}
  </div>
)

/**
 * A new setup's Z axis or a new frame's tool direction being picked, laid out as the card it
 * becomes: its name and its row (`AimRow`). A setup's or frame's direction picked again is picked in
 * its own card.
 */
export const AimBox: FC<{
  name: string
  icon: Icon
  /** The colour the setup or frame is drawn in: the picked direction's. */
  color: string | undefined
  onClose: () => void
  /** Its Machine Z or Tool Z row being picked (`AimRow`). */
  row: ReactNode
  footer: Footer
  onDiscard: () => void
  onConfirm: () => void
}> = ({ name, icon, color, onClose, row, footer, onDiscard, onConfirm }) => (
  <section aria-label={`${name} details`} className={GLASS}>
    <div className="min-h-0 flex-1 overflow-y-auto">
      <CardHeader
        name={name}
        icon={icon}
        color={color}
        closeLabel="Stop picking"
        onClose={onClose}
      />
      <div className="px-3 pb-3">{row}</div>
    </div>
    <BoxFooter footer={footer} onDiscard={onDiscard} onConfirm={onConfirm} />
  </section>
)

/** The candidate pop-up by the pointer (D-15): ↑/↓ and hover light each; a click or Enter chooses. */
export const ChoicePopup: FC<{
  title: string
  at: { x: number; y: number } | null
  rows: ReadonlyArray<{ key: string; label: string; sub: string; regions: Array<number> }>
  onLight: (regions: Array<number>) => void
  onPick: (key: string) => void
  onCancel: () => void
  /** A press off it cancels; on the part (its canvas), where, so the click it makes does nothing else. */
  onClickOff: (onPart: TapPoint | null) => void
}> = ({ title, at, rows, onLight, onPick, onCancel, onClickOff }) => {
  // A row lit goes with the pop-up: it closes without the pointer leaving the row.
  useEffect(() => () => onLight([]), [onLight])
  // Opened by the pointer, else in the middle of the window.
  const anchor = useMemo(() => {
    const x = at?.x ?? window.innerWidth / 2
    const y = at?.y ?? window.innerHeight * 0.4
    return { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) }
  }, [at])
  return (
    <Menu
      open
      // The part stays live under it: a press there is read for whether it was on the canvas.
      modal={false}
      onOpenChange={(open, { reason, event }) => {
        if (open || reason === 'item-press') {
          return
        }
        if (reason === 'outside-press' && event instanceof MouseEvent) {
          const onPart = event.target instanceof Element && event.target.closest('canvas') !== null
          onClickOff(onPart ? { clientX: event.clientX, clientY: event.clientY } : null)
        } else {
          onCancel()
        }
      }}
    >
      <Menu.Popover
        anchor={anchor}
        side="bottom"
        align="start"
        sideOffset={14}
        alignOffset={14}
        collisionPadding={16}
        aria-label={title}
        className="w-72 p-2"
      >
        <p className="mx-1.5 mb-1.5 mt-0.5 text-sm font-semibold text-gray-900 dark:text-zinc-50">
          {title}
        </p>
        {rows.map((row) => (
          <Menu.Item
            key={row.key}
            data-choice-row
            onMouseEnter={() => onLight(row.regions)}
            onFocus={() => onLight(row.regions)}
            onMouseLeave={() => onLight([])}
            onClick={() => onPick(row.key)}
            className="h-10 gap-2 rounded-md text-sm"
          >
            <span className="font-medium">{row.label}</span>
            <span className="ml-auto text-xs text-gray-500">{row.sub}</span>
          </Menu.Item>
        ))}
        <Menu.Divider />
        <Menu.Item onClick={onCancel}>Cancel</Menu.Item>
      </Menu.Popover>
    </Menu>
  )
}
