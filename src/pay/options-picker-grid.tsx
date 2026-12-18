import { Fragment, memo, useMemo, type FC } from 'react'
import { businessDaysText, type CustomerLine, type CustomerOption } from '../quotes/offer'
import { choiceGridOf, type ChoiceGridModel, type GridColumn } from './options-picker-model'
import { Amount, MUTED, PartShares, PickerRadio, type LinePicking } from './options-picker-pieces'

/**
 * A line whose options vary in quantity and delivery: quantities down the side, each delivery a
 * column by its name, so both choices read at a glance and a combination not offered shows "—".
 */

const NotOffered: FC = () => (
  <span className="self-start py-1 text-right text-gray-300 dark:text-zinc-500" title="Not offered">
    —
  </span>
)

/** One offered combination: the whole cell picks it, and it shows its own days under its total. */
const GridCell: FC<{
  option: CustomerOption
  label: string
  picking: LinePicking
}> = ({ option, label, picking }) => {
  const chosen = picking.chosenKey === option.key
  const interactive = picking.readOnly
    ? ''
    : 'cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800'
  return (
    <label
      className={`-mx-2 flex items-start justify-end gap-2 self-start rounded px-2 py-1 ${interactive} ${chosen ? 'bg-gray-100 dark:bg-zinc-800' : ''}`}
    >
      <PickerRadio picking={picking} optionKey={option.key} label={label} />
      <span className="text-right">
        <Amount amount={option.total} currency={picking.currency} />
        {option.deliveryName !== null && option.businessDays !== null ? (
          <span className={`block text-xs ${MUTED}`}>{businessDaysText(option.businessDays)}</span>
        ) : null}
      </span>
    </label>
  )
}

/** A quantity, and under it what that many assemblies hold. */
const QuantityHeader: FC<{ quantity: number; grid: ChoiceGridModel }> = ({ quantity, grid }) => {
  const contents = grid.contentsOf(quantity)
  return (
    <span className="self-start py-1 tabular-nums">
      {quantity}
      {contents.length > 0 ? (
        <span className={`block text-xs ${MUTED}`}>
          {contents.map((share, at) => (
            <Fragment key={share.partId}>
              {at > 0 ? ' · ' : null}
              {/* Each part's count kept whole when the line wraps. */}
              <span className="whitespace-nowrap">
                {share.name} ×{share.pieces}
              </span>
            </Fragment>
          ))}
        </span>
      ) : null}
    </span>
  )
}

const cellLabel = (quantity: number, column: GridColumn): string =>
  column.header ? `${quantity} · ${column.header}` : `${quantity}`

/**
 * The quantities sit straight before the deliveries, and the whole grid ends under Total: every
 * delivery column is the same width on every part, so the parts of one assembly line up, and
 * narrows only when the page has no room.
 */
const DELIVERY_COLUMN = 'minmax(0,160px)'
const QUANTITY_COLUMN = { plain: '56px', withContents: 'minmax(140px,280px)' }

const gridTemplate = (grid: ChoiceGridModel, withContents: boolean): string =>
  `${withContents ? QUANTITY_COLUMN.withContents : QUANTITY_COLUMN.plain} repeat(${grid.columns.length}, ${DELIVERY_COLUMN})`

export const ChoiceGrid: FC<{
  line: CustomerLine
  picking: LinePicking
  /** The columns shared with the other parts of its assembly, so their deliveries line up. */
  columns?: ReadonlyArray<GridColumn> | undefined
}> = memo(({ line, picking, columns }) => {
  const grid = useMemo(() => choiceGridOf(line, columns), [line, columns])
  const isAssembly = line.options.some((option) => option.parts.length > 0)
  const chosen = line.options.find((option) => option.key === picking.chosenKey)
  return (
    <>
      <div
        className="grid items-center justify-end gap-x-4 gap-y-0.5"
        style={{ gridTemplateColumns: gridTemplate(grid, isAssembly) }}
      >
        <span />
        {grid.columns.map((column) => (
          <span
            key={column.key}
            className={`min-w-0 truncate pb-0.5 text-right text-xs font-semibold ${MUTED}`}
          >
            {column.header}
          </span>
        ))}
        {grid.quantities.map((quantity) => (
          <Fragment key={quantity}>
            <QuantityHeader quantity={quantity} grid={grid} />
            {grid.columns.map((column) => {
              const option = grid.optionAt(quantity, column.key)
              return option ? (
                <GridCell
                  key={column.key}
                  option={option}
                  label={cellLabel(quantity, column)}
                  picking={picking}
                />
              ) : (
                <NotOffered key={column.key} />
              )
            })}
          </Fragment>
        ))}
      </div>
      {isAssembly ? (
        chosen ? (
          <PartShares
            shares={chosen.parts}
            currency={picking.currency}
            className="mt-1.5 max-w-sm"
          />
        ) : (
          <p className={`mt-1.5 text-xs ${MUTED}`}>Choose an option to see what each part costs.</p>
        )
      ) : null}
    </>
  )
})
ChoiceGrid.displayName = 'ChoiceGrid'
