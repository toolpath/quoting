import {
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  CircleNotchIcon,
  PauseIcon,
  PlayIcon,
  QueueIcon,
  SubtractSquareIcon,
  XIcon,
} from '@phosphor-icons/react'
import { Alert, Combobox, IconButton, Slider, Tooltip, cn } from '@toolpath/ui'
import { useId, useState, type FC, type ReactElement, type ReactNode, type Ref } from 'react'
import { PLAYBACK_SPEEDS, formatClock, type PlaybackSpeed } from './playback'
import type { RemovalStatus } from './removal/types'
import { useClockReading, type Playback } from './use-playback'
import { Tray } from './viewer-tray'
import { STOCK_MISSING } from './use-stock-artifacts'

/**
 * How finely the slider divides an action. A step is a fraction of the action rather than a number
 * of seconds, so a drag moves smoothly along a five-second finish and an eight-minute rough alike.
 */
const SEEK_STEPS = 1000

/** Shift and an arrow, or Page Up and Down: a twentieth of the action at a press. */
const SEEK_LARGE_STEPS = 20

/**
 * The speeds as the picker lists them: fastest at the top. The list opens upward, so that puts 1×
 * nearest the button, and dropping back to normal speed is the shortest move.
 */
const SPEEDS_FASTEST_FIRST = [...PLAYBACK_SPEEDS].reverse()

/** What a screen reader hears the slider's value as. */
const SECONDS: Intl.NumberFormatOptions = {
  style: 'unit',
  unit: 'second',
  unitDisplay: 'long',
  maximumFractionDigits: 0,
}

/**
 * The speed, picked from a list rather than cycled through: any speed is one selection away,
 * including dropping directly from 25× back to 1×. A pick applies at once, and neither pauses nor
 * seeks — the tool carries on at its new pace.
 *
 * The kit's search-less combobox, with its trigger put together here rather than taken whole:
 * `Combobox.Button` takes no name of its own, so a trigger of our own carries it. It keeps that
 * button's look at the kit's `md` size and `default` variant, with a compact trigger and a wider
 * list to fit the kit's Enter hint. No tooltip: it would sit over the list, which opens the same
 * way, and the value and chevron say enough.
 */
export const SpeedPicker: FC<{ speed: PlaybackSpeed; onSpeed: (speed: PlaybackSpeed) => void }> = ({
  speed,
  onSpeed,
}) => (
  <Combobox<PlaybackSpeed>
    items={SPEEDS_FASTEST_FIRST}
    value={speed}
    onValueChange={(next) => {
      if (next !== null) {
        onSpeed(next)
      }
    }}
    itemToStringLabel={(each) => `${each}×`}
    size="md"
    variant="default"
  >
    <Combobox.Trigger
      nativeButton
      aria-label="Playback speed"
      className={cn(
        'flex h-6 w-12 shrink-0 items-center gap-1 rounded bg-gray-50 px-1.5 text-left',
        'text-xs font-medium tabular-nums text-gray-500 outline-none hover:text-gray-600',
        'focus-visible:ring-2 focus-visible:ring-info/75 dark:bg-zinc-800 dark:text-zinc-100',
        // The kit's pair for the hover above. Without it, hovering in the dark theme turns the
        // value dark grey on a dark ground and it vanishes.
        'dark:hover:text-zinc-100',
        'data-[popup-open]:data-[popup-side=top]:rounded-t-none',
      )}
    >
      <Combobox.Value />
      {/* One caret, pointing the way the list opens. The kit's up-and-down pair reads here as a
          stepper, as if a click would nudge the speed, which it doesn't. */}
      <Combobox.Icon className="ml-auto">
        <CaretUpIcon
          weight="bold"
          className="size-3.5 text-gray-300 dark:text-zinc-400"
          aria-hidden
        />
      </Combobox.Icon>
    </Combobox.Trigger>
    <Combobox.Popover side="top" className="min-w-16">
      {/* Keep all four speeds visible without scrolling. */}
      <Combobox.List className="max-h-none">
        {(each: PlaybackSpeed) => (
          <Combobox.Item key={each} value={each} className="tabular-nums">
            {each}×
          </Combobox.Item>
        )}
      </Combobox.List>
    </Combobox.Popover>
  </Combobox>
)

/**
 * The simulation's controls, in the toolbar's place along the bottom of the model.
 *
 * Play and pause, a slider along the action, the clock, the speed, whether to play on through the
 * part, the actions either side in machining order, and close — which gives the slot back to the
 * toolbar. The same tray as the toolbar, so the one reads as having turned into the other.
 *
 * The only thing here that reads the running clock, so it is the only thing that redraws while
 * the tool moves — ten times a second at most. No keyboard shortcuts of its own: the estimate table
 * owns the keys, and every control here takes its keys from the kit when it has focus.
 *
 * Close is the page's rather than the playback's own, so the page can hand focus back to the
 * toolbar that takes this bar's place; `playRef` is where it hands focus the other way.
 *
 * Material Removal says its own state: busy while it prepares or catches up with a seek, greyed with
 * why where the operation cannot be previewed, and an alert beside the bar when the preview failed.
 */
export const PlaybackBar: FC<{
  playback: Playback
  /** The play and pause button: where focus lands when the toolbar's play button gives way. */
  playRef?: Ref<HTMLButtonElement>
  onClose: () => void
  /** Stock is shown at its planned size, its model not loaded: said in a line over the bar. */
  stockMissing?: boolean
  removalPreview?: boolean
  onRemovalPreview?: (enabled: boolean) => void
  /** What Material Removal is doing, while it is on. */
  removalStatus?: RemovalStatus | null
}> = ({
  playback,
  playRef,
  onClose,
  stockMissing = false,
  removalPreview,
  onRemovalPreview,
  removalStatus = null,
}) => {
  const {
    clock,
    playing,
    speed,
    autoplay,
    toolpath,
    failed,
    canStepBack,
    canStepForward,
    onPlayPause,
    onSeek,
    onSpeed,
    onAutoplay,
    onStep,
  } = playback
  const autoplayTip = autoplay ? 'Turn off autoplay next action' : 'Turn on autoplay next action'
  const { seconds, total } = useClockReading(clock)
  /** Nothing to play: a refused action, or a toolpath that came back empty. */
  const empty = toolpath === null
  /** Asked for and not here yet — including the next action, when autoplay reaches it first. */
  const waiting = toolpath === undefined && !failed
  // Play and the slider need a path: there is none, or none here since asking for it failed.
  const unplayable = empty || failed
  // The slider needs a length to divide even when the action has none.
  const length = total > 0 ? total : 1
  const removalFailed = removalStatus?.kind === 'failed'
  const removalReason = removalStatus?.kind === 'unavailable' ? removalStatus.reason : null
  const removalAlert = useId()

  return (
    <div className="pointer-events-none absolute bottom-0 left-0 z-20 flex w-full flex-col items-center gap-1.5 p-2">
      {/* Not on hover: a preview that failed says so beside the button that asked for it, until
          it is turned off or the operation changes. On a solid ground, as it lies over the part. */}
      {removalFailed ? (
        <div className="pointer-events-auto max-w-full rounded-md bg-white shadow-sm dark:bg-zinc-900">
          <Alert id={removalAlert} variant="danger">
            Removal preview failed for this operation.
          </Alert>
        </div>
      ) : null}
      {stockMissing ? (
        <Tray className="text-xs text-gray-400 dark:text-zinc-300">{STOCK_MISSING}</Tray>
      ) : null}
      <Tray className="max-w-full flex-wrap justify-center gap-1 p-1 px-2">
        {onRemovalPreview ? (
          <BarButton
            label="Material Removal"
            tip={
              <>
                Material Removal
                <br />
                Approximate visual preview only, not CAM verification.
              </>
            }
            reason={removalReason}
            busy={removalStatus?.kind === 'busy'}
            describedBy={removalFailed ? removalAlert : undefined}
            active={removalPreview && removalReason === null}
            turnsOff={removalPreview}
            onClick={() => onRemovalPreview(!removalPreview)}
          >
            <SubtractSquareIcon aria-hidden />
          </BarButton>
        ) : null}
        <BarButton
          ref={playRef}
          label={playing ? 'Pause' : 'Play'}
          disabled={unplayable}
          onClick={onPlayPause}
        >
          {playing ? (
            <PauseIcon weight="fill" aria-hidden />
          ) : (
            <PlayIcon weight="fill" aria-hidden />
          )}
        </BarButton>
        <Slider
          aria-label="Playback position"
          value={Math.min(seconds, length)}
          min={0}
          max={length}
          step={length / SEEK_STEPS}
          largeStep={length / SEEK_LARGE_STEPS}
          format={SECONDS}
          disabled={unplayable || total <= 0}
          onValueChange={onSeek}
          className="w-24 min-w-12 flex-1"
        />
        {/* Held at a width, with figures of one width, so the bar does not shift under the pointer
            every time the clock ticks. */}
        <span className="flex min-w-20 shrink-0 items-center justify-center gap-1 whitespace-nowrap text-xs tabular-nums text-gray dark:text-zinc-300">
          {empty ? (
            'No toolpath'
          ) : failed ? (
            'Toolpath didn’t load'
          ) : waiting ? (
            <>
              <CircleNotchIcon weight="bold" className="size-3.5 animate-spin" aria-hidden />
              Loading…
            </>
          ) : (
            `${formatClock(seconds)} / ${formatClock(total)}`
          )}
        </span>
        <SpeedPicker speed={speed} onSpeed={onSpeed} />
        {/*
          Whether running out of an operation carries on into the next. A switch: its name says
          what it is and never changes, and `aria-pressed` says which way it is set, so a screen
          reader hears "Autoplay next operation, toggle button, pressed" rather than a name that
          contradicts the state read out after it. The tip is for the pointer, and says what a
          press will do. At the speed picker's height, so the two read as the pair of settings they
          are. A playlist rather than an arrow: an arrow here would be a third way to say "next"
          beside the step buttons, and this does not go anywhere when pressed.
        */}
        <Tooltip tip={autoplayTip} side="top" sideOffset={8}>
          <IconButton
            aria-label="Autoplay next operation"
            aria-pressed={autoplay}
            toggled={autoplay}
            variant="muted"
            size="lg"
            onClick={onAutoplay}
            className="rounded"
          >
            <QueueIcon aria-hidden />
          </IconButton>
        </Tooltip>
        <BarButton label="Previous operation" disabled={!canStepBack} onClick={() => onStep(-1)}>
          <CaretLeftIcon weight="bold" aria-hidden />
        </BarButton>
        <BarButton label="Next operation" disabled={!canStepForward} onClick={() => onStep(1)}>
          <CaretRightIcon weight="bold" aria-hidden />
        </BarButton>
        <BarButton label="Close simulation" onClick={onClose}>
          <XIcon weight="bold" aria-hidden />
        </BarButton>
      </Tray>
    </div>
  )
}

/**
 * One of the bar's icon buttons, compact (`lg`, 24px) so the bar stays narrow enough to clear the
 * legend and the costs card at the viewer's common widths. Named for screen readers and pointers.
 *
 * With a `reason` it does not apply here: greyed but focusable (`aria-disabled`), described by the
 * reason, which its tip says in place of the label and a press opens (unless `turnsOff`). `busy` spins a mark on its
 * corner while what it turned on is on its way.
 */
export const BarButton: FC<{
  ref?: Ref<HTMLButtonElement> | undefined
  label: string
  tip?: string | ReactElement
  disabled?: boolean
  reason?: string | null
  busy?: boolean
  /** The id of what is said about it elsewhere: its failure, beside the bar. */
  describedBy?: string | undefined
  active?: boolean | undefined
  /** On, so a press turns it off whatever the reason: greyed does not strand it on. */
  turnsOff?: boolean | undefined
  onClick: () => void
  children: ReactNode
}> = ({
  ref,
  label,
  tip = label,
  disabled = false,
  reason = null,
  busy = false,
  describedBy,
  active,
  turnsOff = false,
  onClick,
  children,
}) => {
  const reasonId = useId()
  // Opened by a press while it does not apply: a tap has no hover to show the reason on.
  const [pressed, setPressed] = useState(false)
  return (
    <>
      <Tooltip
        tip={reason ?? tip}
        side="top"
        sideOffset={8}
        open={reason !== null && pressed ? true : undefined}
        onOpenChange={(open, details) => {
          if (!open && !(reason !== null && details.reason === 'trigger-press')) {
            setPressed(false)
          }
        }}
      >
        <IconButton
          {...(ref === undefined ? {} : { ref })}
          aria-label={label}
          aria-pressed={active}
          aria-disabled={(reason !== null && !turnsOff) || undefined}
          aria-busy={busy || undefined}
          aria-describedby={
            [reason !== null ? reasonId : null, describedBy ?? null]
              .filter((id) => id !== null)
              .join(' ') || undefined
          }
          {...(active === undefined ? {} : { toggled: active })}
          variant="muted"
          size="lg"
          disabled={disabled}
          onClick={() => (reason === null || turnsOff ? onClick() : setPressed(true))}
          className={cn(
            'relative [&_svg]:size-4',
            reason !== null && 'cursor-not-allowed opacity-40 hover:bg-transparent',
          )}
        >
          {children}
          {busy ? (
            <CircleNotchIcon
              weight="bold"
              aria-hidden
              className="pointer-events-none absolute -right-1 -top-1 !size-3 animate-spin text-info"
            />
          ) : null}
        </IconButton>
      </Tooltip>
      {reason !== null ? (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      ) : null}
    </>
  )
}
