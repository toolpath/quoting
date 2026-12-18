import type { FC } from 'react'

/**
 * The mark of a plan edited since it was priced: a quiet orange dot, in a box the size of the
 * other marks, since it is a change to send rather than a fault. Unlabelled, it is only drawn, for
 * a mark that names itself (as one in a tooltip does).
 */
export const PlanChangedDot: FC<{ className: string; label?: string }> = ({ className, label }) => (
  <span
    {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    className={`${className} flex shrink-0 items-center justify-center`}
  >
    <span className="size-2 rounded-full bg-orange-500" />
  </span>
)
