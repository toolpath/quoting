import { ChatTeardropTextIcon } from '@phosphor-icons/react'
import { Tooltip, cn } from '@toolpath/ui'
import { Fragment, useId, useState, type FC } from 'react'
import { CostFields, NoteField, PriceFields } from './option-figures'
import { optionTitle, type OptionsPart, type PricedOption } from './options-view'
import type { PartEdits } from './part-edits'
import { QuantityHeader } from './quantity-header'
import { ICON_BUTTON, LABEL, MUTED, ROW_LINE } from './styles'

/** Quantity, Material, Machining (wider: it carries its hours), Setup, Other, NRE, Price ea., Total, note. */
const COLUMNS =
  'grid grid-cols-[minmax(140px,1.1fr)_minmax(64px,0.7fr)_minmax(116px,1.1fr)_minmax(64px,0.7fr)_minmax(56px,0.6fr)_minmax(72px,0.7fr)_minmax(80px,0.8fr)_minmax(96px,0.9fr)_26px] items-center gap-x-2'

const HEADINGS = ['Material', 'Machining', 'Setup', 'Other', 'NRE', 'Price ea.', 'Total']

const NoteButton: FC<{ title: string; open: boolean; hasNote: boolean; onClick: () => void }> = ({
  title,
  open,
  hasNote,
  onClick,
}) => (
  <Tooltip tip="Note to customer">
    <button
      type="button"
      aria-label={`Note to customer for ${title}`}
      aria-expanded={open}
      onClick={onClick}
      className={cn(ICON_BUTTON, hasNote ? 'text-gray-600 dark:text-zinc-100' : null)}
    >
      <ChatTeardropTextIcon className="size-3.5" aria-hidden />
    </button>
  </Tooltip>
)

/**
 * A part priced only at Unspecified lead time: one row per quantity, each of its figures typed
 * over in place. A row's note opens under it.
 */
export const PlainTable: FC<{
  part: OptionsPart
  priced: Array<PricedOption>
  partNre: number
  format: (value: number) => string
  locked: boolean
  edits: PartEdits
}> = ({ part, priced, partNre, format, locked, edits }) => {
  const [openNotes, setOpenNotes] = useState<ReadonlySet<string>>(new Set())
  const noteIdPrefix = useId()
  const toggleNote = (key: string) =>
    setOpenNotes((current) => {
      const next = new Set(current)
      return next.delete(key) ? next : next.add(key)
    })
  return (
    <div
      role="group"
      aria-label={`${part.name} options`}
      data-tour={locked ? undefined : 'quote-options'}
    >
      <div className={`${COLUMNS} border-b border-gray-300 pb-1.5 dark:border-zinc-600`}>
        <span className={LABEL}>Quantity</span>
        {HEADINGS.map((heading) => (
          <span key={heading} className={`${LABEL} pr-[5px] text-right`}>
            {heading}
          </span>
        ))}
        <span />
      </div>
      {priced.map((cell) => {
        const title = optionTitle(cell)
        const noteOpen = openNotes.has(cell.key) || cell.option.note !== undefined
        return (
          <Fragment key={cell.key}>
            <div className={`${COLUMNS} min-h-[38px] ${ROW_LINE}`}>
              <QuantityHeader
                part={part}
                row={cell.quantity}
                saving={cell.price ? format(cell.price.discount) : null}
                locked={locked}
                edits={edits}
              />
              {cell.price ? (
                <>
                  <CostFields
                    cell={cell}
                    price={cell.price}
                    label={`${part.name}, ${title}`}
                    format={format}
                    locked={locked}
                    edits={edits}
                    hoursFirst
                  />
                  <PriceFields
                    cell={cell}
                    price={cell.price}
                    partNre={partNre}
                    label={`${part.name}, ${title}`}
                    format={format}
                    locked={locked}
                    edits={edits}
                  />
                </>
              ) : (
                <span className={`col-span-7 pr-[5px] text-right ${MUTED}`}>—</span>
              )}
              {locked && !cell.option.note ? (
                <span />
              ) : (
                <NoteButton
                  title={`${part.name}, ${title}`}
                  open={noteOpen}
                  hasNote={cell.option.note !== undefined}
                  onClick={() => toggleNote(cell.key)}
                />
              )}
            </div>
            {noteOpen ? (
              <label
                htmlFor={`${noteIdPrefix}-${cell.key}`}
                className={`flex items-center gap-2 py-1.5 pl-2 ${ROW_LINE}`}
              >
                <span className={LABEL}>Note to customer</span>
                <span className="min-w-0 flex-1">
                  <NoteField
                    id={`${noteIdPrefix}-${cell.key}`}
                    cell={cell}
                    label={`Note to customer text for ${part.name}, ${title}`}
                    locked={locked}
                    edits={edits}
                  />
                </span>
              </label>
            ) : null}
          </Fragment>
        )
      })}
    </div>
  )
}
