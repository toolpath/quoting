import { useId, type FC } from 'react'
import { CostFields, NoteField, PriceFields } from './option-figures'
import { optionTitle, type PricedOption } from './options-view'
import type { PartEdits } from './part-edits'
import { DETAILS_PANEL, LABEL, MUTED } from './styles'

const HEADINGS = ['Material', 'Machining', 'Setup', 'Other', 'NRE', 'Price ea.', 'Total']

/** Seven figures across the panel's whole width; Machining is wider, for its hours. */
const FIGURES = 'grid grid-cols-[1fr_1.7fr_1fr_1fr_1fr_1fr_1fr] items-center gap-x-2 gap-y-0.5'

/**
 * ✎'s panel under an option's row: the part's estimate at this quantity, the option's own NRE,
 * Price ea. and Total, each typed over in place, and its note. The page shows one at a time.
 */
export const OptionDetails: FC<{
  cell: PricedOption
  partNre: number
  format: (value: number) => string
  locked: boolean
  edits: PartEdits
}> = ({ cell, partNre, format, locked, edits }) => {
  const title = optionTitle(cell)
  const noteId = useId()
  return (
    <div role="region" aria-label={`Details for ${title}`} className={DETAILS_PANEL}>
      <div className="font-semibold">{title}</div>
      <div className={`mt-1 ${FIGURES}`}>
        {HEADINGS.map((heading) => (
          <span key={heading} className={`${LABEL} pr-[5px] text-right`}>
            {heading}
          </span>
        ))}
        {cell.price ? (
          <>
            <CostFields
              cell={cell}
              price={cell.price}
              label={title}
              format={format}
              locked={locked}
              edits={edits}
            />
            <PriceFields
              cell={cell}
              price={cell.price}
              partNre={partNre}
              label={title}
              format={format}
              locked={locked}
              edits={edits}
            />
          </>
        ) : (
          <span className={`col-span-7 text-right ${MUTED}`}>Not priced yet</span>
        )}
      </div>
      <label htmlFor={noteId} className="mt-2 flex w-full flex-col gap-0.5">
        <span className={LABEL}>Note to customer</span>
        <NoteField
          id={noteId}
          cell={cell}
          label={`Note to customer for ${title}`}
          locked={locked}
          edits={edits}
        />
      </label>
    </div>
  )
}
