import { ArrowsDownUpIcon, CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react'
import { Button, cn, IconButton, Input, Tooltip, FormField } from '@toolpath/ui'
import { useState, type FC, type ReactNode, type SyntheticEvent } from 'react'
import { Analyzing } from '../common/analyzing'
import { Note } from '../common/note'
import {
  DEFAULT_VISE_GRIP_MM,
  type DirectionAnalysis,
  type DraftFrame,
  type DraftSetup,
  isViseGrip,
  type ViseGrip,
  type Workholding,
  type MachineProcess,
  type PlanDirection,
  SETUP_PROCESSES,
  type SetupProcess,
} from '@toolpath/plan'
import { SegmentedChoice } from '../common/segmented-choice'
import { WorkholdingPicker } from '../profiles/workholding'
import { directionName } from './direction-name'
import type { LevelFold } from './level-fold'
import { PROCESS_WORDS } from './plan-words'

/** The prototype's frosted panel, laid over the model. */
export const GLASS =
  'flex min-h-0 w-full flex-auto flex-col overflow-hidden rounded-xl border border-white/70 bg-white/70 shadow-lg backdrop-blur-md dark:border-zinc-700/60 dark:bg-zinc-900/70'

/**
 * The right column's top box for a level of the plan, the part or a setup or frame: a header as the Feature
 * section's is, and what the level holds under it, scrolling on its own. Folded, the header alone,
 * its line saying in brief what is inside. With no `fold` it stays open: there is no folding it now.
 */
export const LevelPanel: FC<{
  as?: 'aside' | 'section' | undefined
  label: string
  icon: ReactNode
  title: string
  /** Under the title while open. */
  subtitle?: string | undefined
  /** Under the title while folded, in place of `subtitle`. */
  summary?: string | undefined
  /** Beside the title, open or folded: what is flagged here. */
  flags?: ReactNode | undefined
  fold?: LevelFold | undefined
  children: ReactNode
}> = ({ as: Box = 'section', label, icon, title, subtitle, summary, flags, fold, children }) => {
  const folded = fold !== undefined && !fold.open
  const line = folded ? summary : subtitle
  const Caret = folded ? CaretRightIcon : CaretDownIcon
  const heading = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-gray-600 dark:text-zinc-100">
          {title}
        </span>
        {line ? (
          <span className="block truncate text-sm font-normal text-gray-300 dark:text-zinc-400">
            {line}
          </span>
        ) : null}
      </span>
    </>
  )
  const hasFlags = Boolean(flags)
  return (
    <Box aria-label={label} className={GLASS}>
      <div
        className={cn(
          'flex items-center',
          !folded && 'border-b border-gray-100 dark:border-zinc-800',
        )}
      >
        <h2 className="min-w-0 flex-1">
          {fold ? (
            <button
              type="button"
              aria-expanded={fold.open}
              onClick={fold.onToggle}
              className="flex w-full items-center gap-2 py-2 pl-3 pr-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info/75"
            >
              {heading}
              <Caret className="size-3 shrink-0 text-gray-300 dark:text-zinc-500" aria-hidden />
            </button>
          ) : (
            <span className="flex items-center gap-2 py-2 pl-3 pr-3">{heading}</span>
          )}
        </h2>
        {/* Beside the heading, not in it: a flag keeps its own name and tooltip, and folds nothing. */}
        {hasFlags ? (
          <span className="flex shrink-0 items-center gap-2 pr-3 empty:hidden">{flags}</span>
        ) : null}
      </div>
      {/* Hidden, not unmounted: what is folded inside it is as it was left when it opens again. */}
      <div
        hidden={folded}
        className="min-h-0 flex-1 overflow-y-auto [&>section:first-child]:border-t-0"
      >
        {children}
      </div>
    </Box>
  )
}

/** Why a setup can't take a process its machine can't run: said on the choice. */
const notOnMachine = (machine: string | null): string =>
  machine ? `${machine} can’t run this` : 'This setup’s machine can’t run this'

/** Why a setup on a vacuum table can't be 3+2: said on the choice. */
const NO_TILT_ON_TABLE = 'A vacuum table doesn’t tilt'

/** Why a process can't be taken now, or null: its machine can't run it, or 3+2 on a vacuum table. */
const processBlocked = (
  value: SetupProcess,
  processes: ReadonlyArray<MachineProcess> | null,
  machineName: string | null,
  workholding: Workholding,
): string | null =>
  processes && !processes.includes(value)
    ? notOnMachine(machineName)
    : value === '3+2' && workholding === 'vacuumTable'
      ? NO_TILT_ON_TABLE
      : null

/**
 * How a setup holds the part: 3 axis or 3+2, those its machine runs (`processes`, both with no
 * machine), and 3+2 off a vacuum table. Read-only without `onProcess`.
 */
export const ProcessChoice: FC<{
  process: SetupProcess
  /** What the setup's machine runs; null for no machine, which runs both. */
  processes: ReadonlyArray<MachineProcess> | null
  machineName: string | null
  workholding: Workholding
  onProcess?: ((process: SetupProcess) => void) | undefined
}> = ({ process, processes, machineName, workholding, onProcess }) => (
  <SegmentedChoice
    label="Process Type"
    segments={SETUP_PROCESSES.map((value) => ({
      value,
      label: PROCESS_WORDS[value],
      blocked:
        value === process ? null : processBlocked(value, processes, machineName, workholding),
    }))}
    on={(value) => value === process}
    onPick={onProcess}
  />
)

/** A setup's or frame's colour as a small dot, gray where it has none yet. */
export const FolderDot: FC<{ color: string | undefined }> = ({ color }) => (
  <span
    aria-hidden
    className="size-2 shrink-0 rounded-full bg-gray-300 dark:bg-zinc-600"
    style={color ? { backgroundColor: color } : undefined}
  />
)

/**
 * The ways a setup or frame is cut from — its orientation — each with its colour and the
 * direction's name; `action` sits at a row's end (Pick on part, a Z axis box's Flip).
 */
export const DirectionRows: FC<{
  rows: ReadonlyArray<{
    key: string
    label: string
    /** The label for screen readers only, where the section heading says it. */
    labelHidden?: boolean | undefined
    color: string | undefined
    direction: string
    action?: ReactNode | undefined
  }>
}> = ({ rows }) => (
  <dl className="rounded border border-gray-100 px-2 py-1 text-sm dark:border-zinc-800">
    {rows.map((row) => {
      const hasAction = Boolean(row.action)
      return (
        <div key={row.key} className="flex items-center gap-2 py-1">
          <FolderDot color={row.color} />
          <dt className={row.labelHidden ? 'sr-only' : 'flex-1 text-gray dark:text-zinc-300'}>
            {row.label}
          </dt>
          <dd
            className={cn(
              'font-medium tabular-nums text-gray-600 dark:text-zinc-100',
              row.labelHidden && 'flex-1',
            )}
          >
            {row.direction}
          </dd>
          {/* A dl's group holds only dt and dd; `contents` lays the action out as it was. */}
          {hasAction ? <dd className="contents">{row.action}</dd> : null}
        </div>
      )
    })}
  </dl>
)

/** Flip: reverses a Z axis, the tool coming from the other side. An icon button, named for readers. */
export const FlipButton: FC<{ onFlip?: (() => void) | undefined }> = ({ onFlip }) => (
  <Tooltip tip="Flip direction">
    <IconButton
      // An edit of its own, at once: an idle section lets it through (`ClickTarget`).
      data-own-click
      aria-label="Flip"
      variant="secondary"
      size="lg"
      disabled={!onFlip}
      {...(onFlip ? { onClick: onFlip } : {})}
    >
      <ArrowsDownUpIcon aria-hidden weight="bold" />
    </IconButton>
  </Tooltip>
)

/**
 * A setup's direction, as its card shows it under Machine Z axis: its colour, the direction's name,
 * Flip, and Pick on part, which picks it again on the part.
 */
const OrientationRow: FC<{
  label: string
  color: string | undefined
  direction: PlanDirection
  /** Reverse the direction; absent where nothing can be changed. */
  onFlip?: (() => void) | undefined
  /**
   * Flip shown: not on a 3+2 setup's card, whose machine Z is flipped only while its face is
   * being picked.
   */
  flips?: boolean
  /** Pick the direction again on the part; absent where nothing can be changed. */
  onPick?: (() => void) | undefined
}> = ({ label, color, direction, onFlip, flips = true, onPick }) => (
  <DirectionRows
    rows={[
      {
        key: 'z',
        label,
        labelHidden: true,
        color,
        direction: directionName(direction),
        action: (
          <>
            {flips ? <FlipButton onFlip={onFlip} /> : null}
            <Button
              variant="secondary"
              size="sm"
              disabled={!onPick}
              {...(onPick ? { onClick: onPick } : {})}
            >
              Pick on part
            </Button>
          </>
        ),
      },
    ]}
  />
)

/** A vise grip as typed, over the grip shown when it was typed, and whether it was left since. */
interface TypedGrip {
  over: string
  min: string
  max: string
  left: boolean
}

/**
 * A vise setup's grip, Min and Max in millimetres: Toolpath's own (`DEFAULT_VISE_GRIP_MM`) where it
 * states none. Leaving a field, or Enter, states both as shown; a pair that is not `0 < min <= max`
 * is marked and not stated. Read-only without `onViseGrip`.
 */
export const ViseGripFields: FC<{
  grip: ViseGrip | undefined
  onViseGrip?: ((grip: ViseGrip) => void) | undefined
}> = ({ grip, onViseGrip }) => {
  const shown = grip ?? DEFAULT_VISE_GRIP_MM
  const over = `${shown.min} ${shown.max}`
  const [typed, setTyped] = useState<TypedGrip | null>(null)
  // What was typed over another grip (stated since, or undone) is let go.
  const text =
    typed?.over === over
      ? typed
      : { over, min: String(shown.min), max: String(shown.max), left: false }
  const pair = { min: Number(text.min), max: Number(text.max) }
  const valid = isViseGrip(pair)
  const leave = () => {
    if (!valid) {
      setTyped({ ...text, left: true })
      return
    }
    // Let go as it is stated: Undo back to the grip it was typed over shows that grip.
    setTyped(null)
    if (pair.min !== shown.min || pair.max !== shown.max) {
      onViseGrip?.(pair)
    }
  }
  const field = (key: 'min' | 'max', label: string) => (
    <FormField label={label}>
      <Input
        variant="secondary"
        id={`setup-vise-grip-${key}`}
        name={`viseGrip.${key}`}
        type="number"
        step="any"
        textEnd
        suffix="mm"
        value={text[key]}
        invalid={text.left && !valid}
        disabled={!onViseGrip}
        onValueChange={(next) => setTyped({ ...text, [key]: next ?? '', left: false })}
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          }
        }}
      />
    </FormField>
  )
  return (
    <div className="grid grid-cols-2 gap-3">
      {field('min', 'Min grip')}
      {field('max', 'Max grip')}
    </div>
  )
}

/** A card's section label, as Selection Mode's is. */
const SECTION = 'text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-zinc-500'

/**
 * A section of a card that clicks on the part work in: the Machine Z axis (or a frame's tool
 * orientation), Selection Mode, or a 3+2 setup's Frames. One is live at a time, outlined in the
 * folder's colour and nothing more said; the others look alike, dashed. A click anywhere in an idle
 * one makes it live (`onActivate`, given the element clicked); a control clicked then does its own
 * work too where `onActivate` says it may (true), and is held otherwise — a switch's Space or Enter
 * as its click. Flip and help (`data-own-click`) keep their own click, the section left idle. Without
 * `onActivate` it waits, dimmed (`waiting`).
 */
export const ClickTarget: FC<
  SectionTarget & { label: string; color: string | undefined; children: ReactNode }
> = ({ label, live, color, onActivate, children }) => {
  /** A press in the idle section: made live, the control let through only where it may be. */
  const press = (event: SyntheticEvent) => {
    const at = event.target instanceof Element ? event.target : null
    if (at?.closest('[data-own-click]') || onActivate?.(at) === true) {
      return
    }
    event.stopPropagation()
    event.preventDefault()
  }
  return (
    <div
      role="group"
      aria-label={label}
      data-click-target={live ? 'live' : onActivate ? 'idle' : 'waiting'}
      onClickCapture={live ? undefined : press}
      // A switch (Selection mode's) turns by Space or Enter with no click: pressed so too.
      onKeyDownCapture={
        live
          ? undefined
          : (event) => {
              if (
                (event.key === ' ' || event.key === 'Enter') &&
                event.target instanceof Element &&
                event.target.closest('[role="switch"]')
              ) {
                press(event)
              }
            }
      }
      className={cn(
        'flex flex-col gap-1.5 rounded-md border p-2',
        live
          ? 'border-2 border-info'
          : onActivate
            ? 'cursor-pointer border-dashed border-gray-200 hover:border-gray-400 dark:border-zinc-700 dark:hover:border-zinc-500'
            : 'border-dashed border-gray-200 opacity-60 dark:border-zinc-700',
      )}
      style={live && color ? { borderColor: color } : undefined}
    >
      <span className={SECTION}>{label}</span>
      {children}
    </div>
  )
}

/** A card's section as a click target (`ClickTarget`): live, or what pressing it idle does. */
export interface SectionTarget {
  live: boolean
  /** Make it live, given the element clicked; true lets the control clicked do its own work too. */
  onActivate?: ((at: Element | null) => unknown) | undefined
}

/**
 * A Z axis section: a click target where its axis is picked on the part — live while it is
 * (`zAxis`, the pick's row), pressed idle to pick it (`onPick`) — else plain.
 */
const ZSection: FC<{
  label: string
  color: string | undefined
  zAxis: ReactNode | undefined
  onPick: (() => void) | undefined
  children: ReactNode
}> = ({ label, color, zAxis, onPick, children }) =>
  zAxis !== undefined || onPick !== undefined ? (
    <ClickTarget label={label} live={zAxis !== undefined} color={color} onActivate={onPick}>
      {zAxis ?? children}
    </ClickTarget>
  ) : (
    <div className="flex flex-col gap-1.5">
      <span className={SECTION}>{label}</span>
      {children}
    </div>
  )

/**
 * A setup's settings, its card's top: its machine and tool crib (`machineFields`), then its
 * workholding (in a vise, with its grip: `ViseGripFields`), its Process Type — limited to what its
 * machine runs — and its Machine Z axis, the part side facing up. Each change is one plan
 * edit; absent handlers leave it read-only.
 */
export const SetupSettings: FC<{
  setup: Pick<DraftSetup, 'id' | 'workholding' | 'viseGrip' | 'process' | 'direction'>
  /** The setup's machine and tool crib (`SetupMachine`), above the rest. */
  machineFields: ReactNode
  /** What the setup's machine runs, and its name; null for none. */
  machine: { name: string; processes: ReadonlyArray<MachineProcess> } | null
  color: string | undefined
  analysis?: DirectionAnalysis | undefined
  onWorkholding?: ((workholding: Workholding) => void) | undefined
  onViseGrip?: ((grip: ViseGrip) => void) | undefined
  onProcess?: ((process: SetupProcess) => void) | undefined
  onFlip?: (() => void) | undefined
  onPick?: (() => void) | undefined
  onAnalyze?: (() => void) | undefined
  /** In place of its Machine Z axis row: the axis being picked on the part (`AimRow`). */
  zAxis?: ReactNode | undefined
}> = ({
  setup,
  machineFields,
  machine,
  color,
  analysis,
  onWorkholding,
  onViseGrip,
  onProcess,
  onFlip,
  onPick,
  onAnalyze,
  zAxis,
}) => (
  <div className="flex flex-col gap-3">
    {machineFields}
    <hr className="border-gray-100 dark:border-zinc-800" />
    <WorkholdingPicker
      value={setup.workholding}
      disabled={!onWorkholding}
      onChange={(workholding) => onWorkholding?.(workholding)}
    />
    {setup.workholding === 'syntheticVise' ? (
      <ViseGripFields key={setup.id} grip={setup.viseGrip} onViseGrip={onViseGrip} />
    ) : null}
    <div className="flex flex-col gap-1.5">
      <span className={SECTION}>Process Type</span>
      <ProcessChoice
        process={setup.process}
        processes={machine?.processes ?? null}
        machineName={machine?.name ?? null}
        workholding={setup.workholding}
        onProcess={onProcess}
      />
    </div>
    <ZSection label="Machine Z axis" color={color} zAxis={zAxis} onPick={onPick}>
      <OrientationRow
        label="Part side facing up"
        color={color}
        direction={setup.direction}
        onFlip={onFlip}
        flips={setup.process !== '3+2'}
        onPick={onPick}
      />
    </ZSection>
    <AnalyzeRow analysis={analysis} onAnalyze={onAnalyze} />
  </div>
)

/** A frame's settings, its card's top: its tool orientation, and Pick on part where it is given. */
export const FrameSettings: FC<{
  frame: Pick<DraftFrame, 'direction'>
  color: string | undefined
  /** Pick its direction again on the part; absent, it is not offered. */
  onPick?: (() => void) | undefined
  /** In place of its Tool Z row: the direction being picked on the part (`AimRow`). */
  zAxis?: ReactNode | undefined
}> = ({ frame, color, onPick, zAxis }) => (
  <ZSection label="Tool orientation" color={color} zAxis={zAxis} onPick={onPick}>
    <DirectionRows
      rows={[
        {
          key: 'z',
          label: 'Tool Z',
          color,
          direction: directionName(frame.direction),
          action: onPick ? (
            <Button variant="secondary" size="sm" onClick={onPick}>
              Pick on part
            </Button>
          ) : undefined,
        },
      ]}
    />
  </ZSection>
)

/**
 * The features of the directions a 3+2 setup's machine tilts to, on their way (`analyzing`) or
 * failed, with the last refusal and Retry (`onRetry`, absent where nothing can change).
 */
export interface TiltState {
  analyzing: boolean
  refusal?: string | null | undefined
  onRetry?: (() => void) | undefined
}

/** Where a 3+2 setup's tilt directions' features stand, as a direction's analysis says it. */
export const TiltStatus: FC<{ tilt: TiltState }> = ({ tilt }) =>
  tilt.analyzing ? (
    <div role="status">
      <Analyzing label="Analyzing…" detail="its features are on their way" />
    </div>
  ) : (
    <Note
      kind="failed"
      role="status"
      {...(tilt.onRetry ? { action: { label: 'Retry analysis', onClick: tilt.onRetry } } : {})}
    >
      <span className="block font-semibold">Toolpath could not analyze this setup’s tilts</span>
      {tilt.refusal ? <span className="block">Last try: {tilt.refusal}</span> : null}
    </Note>
  )

/** A direction not analyzed yet, with Analyze: nothing can be pinned from it until it is. */
const AnalyzeRow: FC<{
  analysis?: DirectionAnalysis | undefined
  onAnalyze?: (() => void) | undefined
}> = ({ analysis, onAnalyze }) =>
  analysis === 'unanalyzed' ? (
    <div className="mt-2 flex items-center justify-between gap-2 text-sm">
      <span className="text-gray dark:text-zinc-300">Not analyzed yet</span>
      {onAnalyze ? (
        <Tooltip tip="Have Toolpath read this direction's features.">
          <Button variant="secondary" size="sm" onClick={onAnalyze}>
            Analyze direction
          </Button>
        </Tooltip>
      ) : null}
    </div>
  ) : null

export const Row: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <div className="flex items-baseline justify-between gap-4 py-1">
    <dt className="text-gray dark:text-zinc-300">{label}</dt>
    <dd className="text-right font-medium tabular-nums text-gray-600 dark:text-zinc-100">
      {children}
    </dd>
  </div>
)
