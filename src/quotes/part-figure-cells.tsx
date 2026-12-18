import { Tooltip } from '@toolpath/ui'
import type { FC, ReactNode } from 'react'
import { money } from '../common/currencies'
import type { PartSummary } from '../api'
import { formatDuration } from '../estimate/duration'
import { totalFigures, type FiguresTotal, type PartFigures } from './part-figures'
import type { FiguresState } from './use-part-figures'

/*
  The cells a list of parts shows its figures in — the dashboard's opened quote and the Plan and
  Estimate lists both. One set, so a part reads the same wherever it is listed.
*/

const MUTED = 'text-xs text-gray-300 dark:text-zinc-400'

/** A line held at the height of a figure while it loads, so the row does not jump when it lands. */
export const FigureSkeleton: FC = () => (
  <div
    className="my-0.5 h-3.5 w-12 animate-pulse rounded bg-gray-100 dark:bg-zinc-800"
    aria-hidden
  />
)

const Dash: FC<{ tip: string }> = ({ tip }) => (
  <Tooltip tip={tip}>
    <span className="pointer-events-auto relative z-10 text-gray-200 dark:text-zinc-600">—</span>
  </Tooltip>
)

/**
 * A figure, or what stands in for it: a skeleton while it loads, a dash when there is none.
 *
 * A part without its machining times shows a dash rather than its figures: its machining is
 * priced at nothing until they are in, and a cost that leaves the machining out is not a smaller
 * cost, it is a wrong one.
 */
export const Figure: FC<{
  state: FiguresState | undefined
  children: (figures: PartFigures) => ReactNode
}> = ({ state, children }) => {
  if (!state || state.state === 'loading') {
    return <FigureSkeleton />
  }
  if (state.state === 'waiting') {
    return <Dash tip="Machining times are still being calculated" />
  }
  if (state.state === 'error') {
    return <Dash tip={state.message} />
  }
  if (!state.figures.priced) {
    return <Dash tip="No machining times yet" />
  }
  // The last good figures, from a plan the part has moved on from: shown, greyed, until it lands.
  return state.stale ? (
    <Tooltip tip="Out of date: from before the plan changed">
      <span className="pointer-events-auto relative z-10 opacity-50">
        {children(state.figures)}
      </span>
    </Tooltip>
  ) : (
    <>{children(state.figures)}</>
  )
}

/**
 * One piece's figure beneath the run's, or nothing when the run is one piece — the two would say
 * the same thing twice.
 */
export const EachLine: FC<{ quantity: number; children: string }> = ({ quantity, children }) =>
  quantity > 1 ? <div className={MUTED}>{`${children} each`}</div> : null

/** The run's time, with one piece's beneath it. */
export const TimeFigure: FC<{ figures: PartFigures }> = ({ figures }) => (
  <div className="tabular-nums">
    <div className="text-gray-600 dark:text-zinc-100">
      {formatDuration(figures.secondsTotal, { maxUnit: 'h', minUnit: 'm' })}
    </div>
    <EachLine quantity={figures.quantity}>
      {formatDuration(figures.secondsEach, { maxUnit: 'h', minUnit: 'm' })}
    </EachLine>
  </div>
)

/** The part's line total, with one piece's share of it beneath (for more than one piece). */
export const CostFigure: FC<{ figures: PartFigures }> = ({ figures }) => (
  <div className="tabular-nums">
    <div className="text-gray-600 dark:text-zinc-100">
      {money(figures.costTotal, figures.currency)}
    </div>
    <EachLine quantity={figures.quantity}>{money(figures.costEach, figures.currency)}</EachLine>
  </div>
)

export const CountFigure: FC<{ value: number }> = ({ value }) => (
  <span className="tabular-nums text-gray-600 dark:text-zinc-100">{value}</span>
)

/**
 * What a set of parts adds up to, or what stands in while they are read: a skeleton until every
 * part has answered, a dash when none of them is priced.
 *
 * A sum that leaves parts out says so beneath it, rather than passing for the whole total.
 */
export const TotalFigure: FC<{
  parts: ReadonlyArray<PartSummary>
  figures: ReadonlyMap<string, FiguresState>
  children: (total: FiguresTotal) => ReactNode
}> = ({ parts, figures, children }) => {
  if (parts.length === 0) {
    return <span className="text-gray-200 dark:text-zinc-600">—</span>
  }
  const states = parts.map((part) => figures.get(part.id))
  if (states.some((state) => !state || state.state === 'loading')) {
    return <FigureSkeleton />
  }
  const priced = states.flatMap((state) =>
    state?.state === 'ready' && state.figures.priced ? [state.figures] : [],
  )
  if (priced.length === 0) {
    return <span className="text-gray-200 dark:text-zinc-600">—</span>
  }
  const total = totalFigures(priced)
  return (
    <div className="tabular-nums">
      <div className="text-gray-600 dark:text-zinc-100">{children(total)}</div>
      {total.counted < parts.length ? (
        <div className={MUTED}>{`${total.counted} of ${parts.length} parts`}</div>
      ) : null}
    </div>
  )
}
