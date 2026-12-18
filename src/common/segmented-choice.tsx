import { cn, Tooltip } from '@toolpath/ui'
import { useId, useState, type ReactElement } from 'react'

/** One choice of a segmented control: its value, its words, and why it can't be taken, if it can't. */
export interface Segment<V extends string = string> {
  value: V
  label: string
  /** Why it can't be taken now: it is disabled and says so on hover and focus. */
  blocked?: string | null | undefined
}

/** A choice, sitting in its tooltip's wrapper, which the control divides. */
const CHOICE = 'w-full px-1 py-1.5 text-sm font-medium'

/** The choices side by side, a rule between each. */
const CHOICES =
  'grid overflow-hidden rounded border border-gray-100 dark:border-zinc-800 [&>*:not(:first-child)]:border-l [&>*:not(:first-child)]:border-gray-100 dark:[&>*:not(:first-child)]:border-zinc-800'

/** How a choice not taken reads, and one that can't be. */
const CHOICE_IDLE =
  'text-gray hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300 disabled:hover:bg-transparent aria-disabled:cursor-not-allowed aria-disabled:text-gray-300 aria-disabled:hover:bg-transparent dark:text-zinc-300 dark:disabled:text-zinc-500 dark:aria-disabled:text-zinc-500'

const CHOICE_ON = 'bg-info/15 font-semibold text-info'

/**
 * Choices side by side, as one control: a setup's Process Type, a machine's supported processes.
 * One taken at a time (`multi` off: a radio group), or each on or off by itself (`multi`: toggle
 * buttons, `aria-pressed`). Read-only without `onPick`.
 */
export const SegmentedChoice = <V extends string>({
  label,
  segments,
  on,
  onPick,
  multi = false,
}: {
  label: string
  segments: ReadonlyArray<Segment<V>>
  /** Whether a choice is taken. */
  on: (value: V) => boolean
  /** A choice pressed: taken, or — `multi` — turned on or off. */
  onPick?: ((value: V) => void) | undefined
  multi?: boolean | undefined
}): ReactElement => (
  <div
    role={multi ? 'group' : 'radiogroup'}
    aria-label={label}
    className={CHOICES}
    style={{ gridTemplateColumns: `repeat(${segments.length}, minmax(0, 1fr))` }}
  >
    {segments.map((segment) => (
      <Choice
        key={segment.value}
        segment={segment}
        taken={on(segment.value)}
        onPick={onPick}
        multi={multi}
      />
    ))}
  </div>
)

/**
 * One choice. One that can't be taken stays focusable, as `ActionsBar`'s actions do, so its reason
 * is reached from the keyboard and by touch as well as on hover: `aria-disabled`, described by the
 * reason, and a press only shows it.
 */
const Choice = <V extends string>({
  segment: { value, label, blocked = null },
  taken,
  onPick,
  multi,
}: {
  segment: Segment<V>
  taken: boolean
  onPick?: ((value: V) => void) | undefined
  multi: boolean
}): ReactElement => {
  const reasonId = useId()
  // Opened by a press while blocked: a tap has no hover to show the reason on.
  const [pressed, setPressed] = useState(false)
  return (
    <Tooltip
      tip={blocked}
      open={blocked !== null && pressed ? true : undefined}
      onOpenChange={(open, details) => {
        if (!open && !(blocked !== null && details.reason === 'trigger-press')) {
          setPressed(false)
        }
      }}
    >
      <span className="flex">
        <button
          type="button"
          {...(multi ? { 'aria-pressed': taken } : { role: 'radio', 'aria-checked': taken })}
          disabled={!onPick}
          aria-disabled={blocked !== null || undefined}
          aria-describedby={blocked !== null ? reasonId : undefined}
          onClick={() => {
            if (blocked !== null) {
              setPressed(true)
            } else if (multi || !taken) {
              onPick?.(value)
            }
          }}
          className={cn(CHOICE, taken ? CHOICE_ON : CHOICE_IDLE)}
        >
          {label}
        </button>
        {blocked !== null ? (
          <span id={reasonId} className="sr-only">
            {blocked}
          </span>
        ) : null}
      </span>
    </Tooltip>
  )
}
