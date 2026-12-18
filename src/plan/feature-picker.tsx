import { cn } from '@toolpath/ui'
import type { FC } from 'react'
import { type PlanReading, type PlanRules, stateOf } from '@toolpath/plan'
import { toggleClass } from './plan-tools'
import type { SelectedFeature } from './selection'
import { readingDetail, stateText } from './plan-words'

/** One of the features a click could have meant: pressed where it is the one taken. */
interface PickerOption {
  tag: string
  label: string
  detail?: string
  /** Its direction's colour, as CSS. */
  color?: string | undefined
  on: boolean
}

/** The features a click could have meant, as the picker offers them. */
export interface PickerView {
  /** The options' accessible name. */
  label: string
  options: Array<PickerOption>
}

/** What the picker needs of the part. */
export interface PickerPart {
  featureLabel: (tag: string) => string
  /** A feature's direction's colour, as CSS, where the options are to carry it. */
  colorOf?: (tag: string) => string | undefined
}

export interface PickerInput {
  feature: Pick<SelectedFeature, 'tag' | 'readings'>
  /** The plan as it is, as an option's detail says where each feature is. */
  now: PlanReading
  context: PlanRules
  part: PickerPart
}

/**
 * The selected feature's readings as the picker offers them, where it read more than one: the
 * feature selected pressed. Null with one reading.
 */
export const pickerView = ({ feature, now, context, part }: PickerInput): PickerView | null =>
  feature.readings.length < 2
    ? null
    : {
        label: 'Features on this face',
        options: feature.readings.map((tag) => ({
          tag,
          on: tag === feature.tag,
          label: part.featureLabel(tag),
          detail: readingDetail(
            context.regionsOf(tag).length,
            stateText(stateOf(tag, now, context.regionsOf), ''),
          ),
          color: part.colorOf?.(tag),
        })),
      }

/**
 * The features a click could have meant, each pressable: the one taken pressed, picking another
 * says which was meant, and one is lit on the part while the pointer is on it. `compact`, a row
 * of chips above the chosen one's details.
 */
export const FeaturePicker: FC<
  PickerView & {
    compact?: boolean
    onPick: (tag: string) => void
    /** Light a feature offered while the pointer is on it, or none. */
    onHover: (tag: string | null) => void
  }
> = ({ label, options, compact = false, onPick, onHover }) => (
  // The pointer leaving the options lights none: hover only, as focus and blur do it from the keys.
  <div className="flex flex-col gap-1" onMouseLeave={() => onHover(null)}>
    <div
      role="group"
      aria-label={label}
      className={cn('flex', compact ? 'flex-row flex-wrap gap-1' : 'flex-col gap-0.5')}
    >
      {options.map((option) => (
        <button
          key={option.tag}
          type="button"
          aria-pressed={option.on}
          onClick={() => onPick(option.tag)}
          onMouseEnter={() => onHover(option.tag)}
          onFocus={() => onHover(option.tag)}
          onBlur={() => onHover(null)}
          className={cn(
            toggleClass(option.on),
            compact
              ? 'max-w-full gap-1 rounded-full px-2 py-0.5 text-2xs'
              : 'items-baseline justify-start gap-2 rounded px-1.5 py-1 text-left text-xs',
          )}
        >
          {option.color ? (
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: option.color }}
            />
          ) : null}
          <span className="min-w-0 flex-1 truncate font-medium text-gray-600 dark:text-zinc-100">
            {option.label}
          </span>
          {option.detail && !compact ? (
            <span className="shrink-0 text-2xs text-gray-300 dark:text-zinc-400">
              {option.detail}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  </div>
)
