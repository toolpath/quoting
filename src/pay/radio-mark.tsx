import type { FC } from 'react'

/**
 * The circle a hidden radio input is drawn as: the package's muted checkbox, round — a bordered
 * white circle that fills grey with a white dot when chosen. Drawn here because the package has no
 * radio, and on the same recessed dark surface the estimate table gives its boxes.
 *
 * Put it straight after an `<input type="radio" className="peer sr-only">`, whose focus it shows.
 */
export const RadioMark: FC<{ checked: boolean; disabled: boolean }> = ({ checked, disabled }) => (
  <span
    aria-hidden
    className={`flex size-4 shrink-0 items-center justify-center rounded-full border ring-info/75 ring-offset-1 peer-focus-visible:ring-2 dark:ring-offset-zinc-950 ${
      checked
        ? 'border-gray-300 bg-gray-300 dark:border-zinc-700 dark:bg-zinc-800'
        : 'border-gray-300 bg-white dark:border-zinc-500 dark:bg-zinc-950'
    } ${disabled ? 'saturate-50' : ''}`}
  >
    {checked ? <span className="size-1.5 rounded-full bg-white" /> : null}
  </span>
)
