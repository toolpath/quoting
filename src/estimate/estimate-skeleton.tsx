import type { FC } from 'react'

/**
 * The estimate table, before there is an estimate.
 *
 * The shape of the thing being waited for rather than a message about waiting. A part opened
 * seconds after it was uploaded has a model to look at and no machining times yet; this holds the
 * table's place while they are calculated, so the page arrives in one piece and then fills in,
 * instead of jumping when the rows appear.
 *
 * The blocks are the Toolpath frontend's: `bg-gray-100 animate-pulse`, laid out in the real
 * table's own column track so the widths do not shift when the rows replace them. Rows fade down
 * the page — a skeleton that pulses at full strength all the way down reads as content rather
 * than as an absence.
 */
const WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-1/3', 'w-3/4', 'w-2/5']

const Block: FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`h-3.5 animate-pulse rounded bg-gray-100 dark:bg-zinc-800 ${className}`} />
)

const COLUMNS = 'grid grid-cols-[2.5rem_minmax(0,1fr)_10rem_9rem_9rem] items-center gap-2'

export const EstimateSkeleton: FC = () => (
  <div
    // `aria-busy` rather than `aria-hidden`: this is the table, in the state of not being ready,
    // and a screen reader should hear that something is coming rather than nothing at all.
    aria-busy="true"
    aria-label="Reading this part’s machining times"
    className="overflow-hidden rounded-xl border border-gray-100 bg-white dark:border-zinc-800 dark:bg-zinc-900"
  >
    <div
      className={`${COLUMNS} border-b border-gray-100 bg-gray-50 py-2 pl-3 pr-4 dark:border-zinc-800 dark:bg-zinc-800/50`}
    >
      <div />
      <Block className="w-16" />
      <Block className="w-14" />
      <Block className="w-12" />
      <Block className="w-12" />
    </div>

    {WIDTHS.map((width, index) => (
      <div
        key={`${index}:${width}`}
        className={`${COLUMNS} border-b border-gray-100 py-2.5 pl-3 pr-4 last:border-0 dark:border-zinc-800`}
        // Later rows are fainter, so the list reads as trailing off rather than as six real ones.
        style={{ opacity: 1 - index * 0.13 }}
      >
        <div className="flex justify-center">
          <Block className="size-3.5 rounded-sm" />
        </div>
        {/* Indented like the children under a setup, so the shape says "a tree is coming". */}
        <Block className={`${width} ${index % 3 === 0 ? '' : 'ml-5'}`} />
        <Block className="w-12" />
        <Block className="w-14" />
        <Block className="w-16" />
      </div>
    ))}
  </div>
)
