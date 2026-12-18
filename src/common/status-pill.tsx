import type { FC } from 'react'
import type { QuoteStatus } from '../api'
import { QUOTE_STATUS_LABELS } from '../quotes/quote-status'

/** Three: ready to send, sent, and answered. `new` is none of them. */
const SEGMENTS = 3

/** The quote pages' own names for them, so the bar and the dropdown that changes it agree. */
const LABEL = QUOTE_STATUS_LABELS

/**
 * How far each status fills the bar.
 *
 * A table rather than the status's position in the shared order, because the order is no longer a
 * distance: `won` and `lost` are not one further along than each other, they are the two ways the
 * same last step can go. Reading an index as a count would have drawn Lost as fuller than Won.
 */
const FILLED: Record<QuoteStatus, number> = {
  new: 0,
  estimated: 1,
  sent: 2,
  won: SEGMENTS,
  lost: SEGMENTS,
}

/**
 * The colour a status fills its segments in, which is what a column of them is read by: yellow
 * while it waits to go out, orange once it has gone and waits for an answer, then green or red for
 * the answer. `new` fills none, so its colour is never seen.
 */
const FILL: Record<QuoteStatus, string> = {
  new: 'bg-gray-100',
  estimated: 'bg-warning',
  sent: 'bg-orange-500',
  won: 'bg-success',
  lost: 'bg-danger',
}

/**
 * A quote's status as three segments and a word.
 *
 * `new` fills none — nothing has happened yet — and a quote that has been answered fills them
 * all, in the colour of the answer: green for won, red for lost. On the way there it is yellow when
 * ready to send and orange once sent (see {@link FILL}). The word beneath says which, and the bar is
 * what a person reads down a column of them.
 */
export const StatusPill: FC<{
  status: QuoteStatus
  /**
   * On one line — the word, then the segments to its right as small squares — where the status
   * stands alone, as in the summary over a quote's parts, rather than down a column of them.
   */
  inline?: boolean
}> = ({ status, inline = false }) => {
  const filled = FILLED[status]
  const fill = FILL[status]
  const empty = 'bg-gray-100 dark:bg-zinc-800'

  if (inline) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-sm text-gray-600 dark:text-zinc-100">{LABEL[status]}</span>
        <div className="flex gap-1" role="img" aria-label={`Status: ${LABEL[status]}`}>
          {Array.from({ length: SEGMENTS }, (_, index) => (
            <span key={index} className={`size-3 rounded-[3px] ${index < filled ? fill : empty}`} />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex gap-0.5" role="img" aria-label={`Status: ${LABEL[status]}`}>
        {Array.from({ length: SEGMENTS }, (_, index) => (
          <span
            key={index}
            className={`h-2.5 w-7 rounded-sm ${
              index < filled ? fill : 'bg-gray-100 dark:bg-zinc-800'
            }`}
          />
        ))}
      </div>
      <span className="text-xs text-gray-300 dark:text-zinc-400">{LABEL[status]}</span>
    </div>
  )
}

/** A status's segments alone, small and without the word — the mark beside a choice in its menu. */
export const StatusSegments: FC<{ status: QuoteStatus }> = ({ status }) => (
  <span className="flex gap-0.5" aria-hidden>
    {Array.from({ length: SEGMENTS }, (_, index) => (
      <span
        key={index}
        className={`size-2 rounded-[2px] ${index < FILLED[status] ? FILL[status] : 'bg-gray-100 dark:bg-zinc-800'}`}
      />
    ))}
  </span>
)
