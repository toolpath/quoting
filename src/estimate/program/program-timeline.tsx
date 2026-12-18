import {
  CaretLeftIcon,
  CaretRightIcon,
  PauseIcon,
  PlayIcon,
  QueueIcon,
  SubtractSquareIcon,
  XIcon,
} from '@phosphor-icons/react'
import { Alert, cn, Tooltip } from '@toolpath/ui'
import {
  memo,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { BarButton, SpeedPicker } from '../../viewer/playback-bar'
import type { RemovalStatus } from '../../viewer/removal/types'
import { useClockReading, type Playback } from '../../viewer/use-playback'
import { formatDuration } from '../duration'
import type { ProgramOperation } from './catalog'

/**
 * One operation's block on the bar. Its own memoized component, so a clock tick (ten a second while
 * playing) or a pick redraws the block that changed and not the hundred more beside it.
 */
const TimelineBlock = memo(
  ({
    operation,
    active,
    related,
    faded,
    color,
    position,
    press,
  }: {
    operation: ProgramOperation
    active: boolean
    related: boolean
    faded: boolean
    color: string
    /** Where the clock stands in this block, on the one being shown; null elsewhere. */
    position: number | null
    press: (key: string, event: MouseEvent<HTMLButtonElement>) => void
  }) => {
    const background =
      operation.line.enabled || active
        ? color
        : `repeating-linear-gradient(135deg, ${color} 0 2px, transparent 2px 4px)`
    return (
      <div
        data-operation={operation.sourceKey}
        className="relative h-full [&>[data-trigger]]:block [&>[data-trigger]]:h-full"
        style={{
          flex: `${Math.max(0.001, operation.seconds)} 1 0`,
          minWidth: active || related ? 4 : 2,
        }}
      >
        <Tooltip tip={operation.line.name}>
          <button
            type="button"
            aria-pressed={active}
            aria-label={`Inspect ${operation.line.name}, setup ${String(operation.line.metadata?.setupNumber)}, operation ${String(operation.line.metadata?.operationNumber)}`}
            className="block size-full border-r border-white focus-visible:z-10 focus-visible:outline-info dark:border-zinc-900"
            style={{
              borderLeftWidth: operation.toolChange ? 2 : 0,
              background,
              opacity: faded ? 0.6 : 1,
            }}
            onClick={(event) => press(operation.sourceKey, event)}
          />
        </Tooltip>
        {active && position !== null ? (
          <span
            aria-hidden
            data-testid="timeline-position"
            className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 rounded-full bg-gray-700 ring-1 ring-white dark:bg-white dark:ring-zinc-900"
            style={{ left: `${position * 100}%` }}
          />
        ) : null}
      </div>
    )
  },
)

export const ProgramTimeline = ({
  playback,
  operations,
  current,
  members,
  label,
  colorOf,
  cycle,
  removal,
  removalStatus,
  pick,
  clearFocus,
  whole,
  changeRemoval,
}: {
  playback: Playback
  operations: ReadonlyArray<ProgramOperation>
  current: ProgramOperation | undefined
  members: ReadonlySet<string>
  label: string | null
  colorOf: (folder: string) => string
  cycle: number
  removal: boolean
  removalStatus: RemovalStatus | null
  pick: (key: string) => void
  clearFocus: () => void
  whole: () => void
  changeRemoval: (value: boolean) => void
}) => {
  const { seconds, total } = useClockReading(playback.clock)
  // Where the clock stands in the current operation, for the tick on its block; none until its
  // toolpath has landed, as nothing can be scrubbed before then.
  const scrubbable = Boolean(current && playback.open && total > 0 && playback.toolpath)
  const position = scrubbable ? Math.min(1, Math.max(0, seconds / total)) : null
  const dragged = useRef(false)
  // The newest of what a press needs, read when it comes, so the blocks never see these change.
  const latest = useRef({ playback, pick, active: current?.sourceKey, position, total })
  useLayoutEffect(() => {
    latest.current = { playback, pick, active: current?.sourceKey, position, total }
  })
  const press = useCallback((key: string, event: MouseEvent<HTMLButtonElement>) => {
    const { playback, pick, active, position, total } = latest.current
    // A drag across the bar has scrubbed already: its release is not a pick.
    if (dragged.current) {
      dragged.current = false
      return
    }
    if (key === active && position !== null) {
      // A press on the operation being shown moves the clock to that point.
      const box = event.currentTarget.getBoundingClientRect()
      const at = box.width > 0 ? (event.clientX - box.left) / box.width : 1
      playback.onSeek(Math.min(1, Math.max(0, at)) * total)
    } else {
      pick(key)
    }
  }, [])
  const scrub = (event: PointerEvent<HTMLDivElement>) => {
    const block = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-operation]')
    const key = block?.dataset.operation
    if (!block || !key) {
      return
    }
    dragged.current = true
    if (key !== current?.sourceKey) {
      pick(key)
    } else if (scrubbable) {
      const box = block.getBoundingClientRect()
      playback.onSeek(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * total)
    }
  }
  const removalAlert = useId()
  const failure = removalStatus?.kind === 'failed'
  const reason = !current
    ? 'Select an operation to preview removal'
    : removalStatus?.kind === 'unavailable'
      ? removalStatus.reason
      : null
  return (
    <div className="@container pointer-events-auto grid gap-1">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-lg border border-gray-100 bg-white px-1.5 py-1.5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex w-full shrink-0 items-center gap-2.5 @3xl:w-auto">
          <div className="flex items-center gap-1">
            <BarButton
              label="Previous operation"
              disabled={!playback.canStepBack}
              onClick={() => playback.onStep(-1)}
            >
              <CaretLeftIcon weight="bold" aria-hidden />
            </BarButton>
            <BarButton
              label={playback.playing ? 'Pause' : 'Play'}
              disabled={!playback.playable}
              onClick={playback.onPlayPause}
            >
              {playback.playing ? <PauseIcon weight="fill" /> : <PlayIcon weight="fill" />}
            </BarButton>
            <BarButton
              label="Next operation"
              disabled={!playback.canStepForward}
              onClick={() => playback.onStep(1)}
            >
              <CaretRightIcon weight="bold" aria-hidden />
            </BarButton>
          </div>
          <SpeedPicker speed={playback.speed} onSpeed={playback.onSpeed} />
          <div className="flex items-center gap-1">
            <BarButton
              label="Autoplay next operation"
              tip={
                playback.autoplay
                  ? 'Turn off autoplay next operation'
                  : 'Turn on autoplay next operation'
              }
              active={playback.autoplay}
              onClick={playback.onAutoplay}
            >
              <QueueIcon aria-hidden />
            </BarButton>
            <BarButton
              label="Material Removal"
              tip={removal ? 'Turn off Material Removal' : 'Turn on Material Removal'}
              active={removal}
              busy={removalStatus?.kind === 'busy'}
              reason={reason}
              describedBy={failure ? removalAlert : undefined}
              turnsOff={removal}
              onClick={() => changeRemoval(!removal)}
            >
              <SubtractSquareIcon aria-hidden />
            </BarButton>
          </div>
        </div>
        <div
          role="group"
          aria-label="Operations timeline"
          className="flex h-6 min-w-40 flex-1 touch-none items-stretch overflow-x-auto"
          onPointerDown={() => {
            dragged.current = false
          }}
          onPointerMove={(event) => {
            if (event.buttons === 1) {
              scrub(event)
            }
          }}
        >
          {operations.map((operation) => {
            const active = operation.sourceKey === current?.sourceKey
            const related = members.has(operation.sourceKey)
            return (
              <TimelineBlock
                key={operation.sourceKey}
                operation={operation}
                active={active}
                related={related}
                faded={related && current !== undefined && !active}
                color={active || related ? colorOf(operation.folder) : '#d1d5db'}
                position={active ? position : null}
                press={press}
              />
            )
          })}
        </div>
        {/* As wide as the time alone until something is shown, then one width, so the names
        changing under a scrub don't move the blocks. */}
        <div
          className={cn(
            'flex shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap pr-1 text-xs',
            (label !== null || current !== undefined) && 'w-72',
          )}
        >
          {label ? (
            <span className="flex min-w-0 items-center rounded-full bg-info/15 px-1.5 text-gray-600 dark:text-zinc-200">
              <button type="button" className="truncate" onClick={whole}>
                {label}
              </button>
              <button type="button" className="p-1" aria-label="Clear focus" onClick={clearFocus}>
                <XIcon />
              </button>
            </span>
          ) : null}
          <span className="min-w-0 flex-1 truncate">{current?.line.name}</span>
          <span aria-label="Cycle time" className="text-gray-400 tabular-nums">
            {formatDuration(cycle)}
          </span>
        </div>
      </div>
      {failure ? (
        <Alert id={removalAlert} variant="danger">
          Removal preview failed for this operation.
        </Alert>
      ) : null}
      {playback.failed ? <Alert variant="danger">Toolpath didn’t load</Alert> : null}
    </div>
  )
}
