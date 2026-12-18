import { memo, useCallback, useId, useMemo, type FC, type ReactNode } from 'react'
import {
  choiceLayoutOf,
  deliveryWording,
  type ChoiceLayout,
  type CustomerLine,
  type CustomerOption,
} from '../quotes/offer'
import { ChoiceGrid } from './options-picker-grid'
import {
  lineKeyOf,
  asksForChoice,
  chosenOptionOf,
  listsParts,
  noteLinesOf,
  sharedGridColumns,
  type GridColumn,
  type PickerSelection,
} from './options-picker-model'
import {
  Amount,
  AssemblyTag,
  MUTED,
  PartShares,
  PickerRadio,
  columnsClass,
  type LinePicking,
} from './options-picker-pieces'

export { pickerTotal, unchosenCount, type PickerSelection } from './options-picker-model'

/**
 * What the customer is offered, and where they choose (spec § How the customer chooses): Part ·
 * Quantity · Delivery · [Parts] · Total. A line with one option is a plain row, already chosen;
 * one varying in quantity or delivery alone is a radio list; one varying in both is a choice
 * grid. Shared by the customer link and Preview as customer. No price per piece, ever (D-19).
 */

const ROW_RULE = 'border-b border-gray-100 dark:border-zinc-800'

const CHOICE_HINT: Record<Exclude<ChoiceLayout, 'single'>, string> = {
  list: '· choose one',
  grid: '· choose a quantity and delivery',
}

const noop = () => undefined

/** "4 per assembly · choose one": what follows the name of a part listed under its assembly. */
const lineHint = (line: CustomerLine, hint?: string): string =>
  [line.perAssembly === undefined ? null : `${line.perAssembly} per assembly`, hint]
    .filter(Boolean)
    .join(' ')

const LineName: FC<{ line: CustomerLine; hint?: string }> = ({ line, hint }) => {
  const said = lineHint(line, hint)
  return (
    <>
      {line.name}
      {line.kind === 'assembly' ? <AssemblyTag /> : null}
      {said ? <span className={`font-normal ${MUTED}`}> {said}</span> : null}
    </>
  )
}

/** An option's delivery wording, with its notes under it where they aren't listed apart. */
const DeliveryCell: FC<{ line: CustomerLine; option: CustomerOption; withNotes: boolean }> = ({
  line,
  option,
  withNotes,
}) => (
  <span>
    {deliveryWording(line, option)}
    {withNotes
      ? option.notes.map((note) => (
          <span key={note} className={`block text-xs ${MUTED}`}>
            {note}
          </span>
        ))
      : null}
  </span>
)

/** Quantity, delivery, [parts] and total: the cells every option's row ends with. */
const OptionCells: FC<{
  line: CustomerLine
  option: CustomerOption
  withParts: boolean
  withNotes: boolean
  currency: string
}> = ({ line, option, withParts, withNotes, currency }) => (
  <>
    <span className="tabular-nums">{option.quantity}</span>
    <DeliveryCell line={line} option={option} withNotes={withNotes} />
    {withParts ? <PartShares shares={option.parts} currency={currency} className="pt-0.5" /> : null}
    <Amount amount={option.total} currency={currency} />
  </>
)

/** The notes of a line with a choice, one line each, so none hides behind an unchosen option. */
const NoteLines: FC<{ line: CustomerLine }> = ({ line }) => (
  <>
    {noteLinesOf(line).map((note) => (
      <p key={note.key} className={`mt-1 text-xs ${MUTED}`}>
        {note.text}
      </p>
    ))}
  </>
)

/** One row per option, its radio just before its quantity. */
const ChoiceList: FC<{ line: CustomerLine; withParts: boolean; picking: LinePicking }> = ({
  line,
  withParts,
  picking,
}) => {
  const radioId = useId()
  return (
    <>
      {line.options.map((option) => (
        <label
          key={option.key}
          htmlFor={`${radioId}-${option.key}`}
          className={`${columnsClass(withParts)} items-start rounded py-1 ${
            picking.readOnly ? '' : 'cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800'
          } ${picking.chosenKey === option.key ? 'bg-gray-100 dark:bg-zinc-800' : ''}`}
        >
          <span className="flex justify-end">
            <PickerRadio picking={picking} optionKey={option.key} id={`${radioId}-${option.key}`} />
          </span>
          <OptionCells
            line={line}
            option={option}
            withParts={withParts}
            withNotes={false}
            currency={picking.currency}
          />
        </label>
      ))}
    </>
  )
}

/** Under the table's columns, from Quantity's left edge to Total's right edge. */
const UnderColumns: FC<{ withParts: boolean; children: ReactNode }> = ({ withParts, children }) => (
  <div className={columnsClass(withParts)}>
    <span />
    <div className="col-[2/-1] min-w-0">{children}</div>
  </div>
)

interface LineProps {
  line: CustomerLine
  /** Listed under its assembly: the name steps in behind a rule. */
  nested: boolean
  withParts: boolean
  currency: string
  readOnly: boolean
  chosenKey: string | null
  onSelect: (lineId: string, optionKey: string) => void
  /** Under an assembly: the grid columns its parts share. */
  gridColumns?: ReadonlyArray<GridColumn> | undefined
}

/** A line with a choice: its name and hint, then its radio list or grid, then its notes. */
const ChoiceLine: FC<LineProps & { layout: Exclude<ChoiceLayout, 'single'> }> = ({
  line,
  nested,
  withParts,
  currency,
  readOnly,
  chosenKey,
  onSelect,
  layout,
  gridColumns,
}) => {
  const group = useId()
  const lineKey = lineKeyOf(line)
  const onPick = useCallback((key: string) => onSelect(lineKey, key), [onSelect, lineKey])
  const picking = useMemo<LinePicking>(
    () => ({ group, chosenKey, readOnly, currency, onPick }),
    [group, chosenKey, readOnly, currency, onPick],
  )
  return (
    <div role="radiogroup" aria-label={`${line.name} options`}>
      <div className={`px-3 pb-1 font-semibold ${nested ? 'pl-7' : ''}`}>
        <LineName line={line} hint={CHOICE_HINT[layout]} />
      </div>
      {layout === 'list' ? (
        <ChoiceList line={line} withParts={withParts} picking={picking} />
      ) : null}
      <UnderColumns withParts={withParts}>
        {layout === 'grid' ? (
          <ChoiceGrid line={line} picking={picking} columns={gridColumns} />
        ) : null}
        <NoteLines line={line} />
      </UnderColumns>
    </div>
  )
}

const NESTED_RULE = (
  <span
    aria-hidden
    className="absolute top-0 bottom-0 left-[17px] border-l border-gray-200 dark:border-zinc-700"
  />
)

/** One line the customer chooses on: a part, or an assembly's combined line. */
const OptionsLine: FC<LineProps> = memo((props) => {
  const { line, nested, withParts, currency } = props
  const layout = choiceLayoutOf(line)
  return (
    <div className={`relative py-2.5 ${ROW_RULE}`}>
      {nested ? NESTED_RULE : null}
      {layout === 'single' ? (
        <div className={`${columnsClass(withParts)} items-start`}>
          <span className={`font-semibold ${nested ? 'pl-4' : ''}`}>
            <LineName line={line} />
          </span>
          <OptionCells
            line={line}
            option={line.options[0]!}
            withParts={withParts}
            withNotes
            currency={currency}
          />
        </div>
      ) : (
        <ChoiceLine {...props} layout={layout} />
      )}
    </div>
  )
})
OptionsLine.displayName = 'OptionsLine'

/** An assembly whose parts don't combine: its name, then each part as a line of its own. */
const NameOnlyLine: FC<{ line: CustomerLine }> = ({ line }) => (
  <div className={`px-3 py-2.5 font-semibold ${ROW_RULE}`}>
    <LineName line={line} />
  </div>
)

const introFor = (itemWord: 'part' | 'item'): string =>
  `Some ${itemWord}s come in more than one option. Your total updates when you change a selection.`

export const OptionsPicker: FC<{
  lines: Array<CustomerLine>
  currency: string
  /** Each line's chosen option key, by `lineKeyOf`. A one-option line is chosen without an entry. */
  selection: PickerSelection
  onSelect?: (lineId: string, optionKey: string) => void
  /** Shown as the customer sees it, with nothing to click: Preview as customer. */
  readOnly?: boolean
  itemWord?: 'part' | 'item'
  /** Said above the lines where one has a choice, in place of the customer's own words. */
  intro?: string
}> = ({
  lines,
  currency,
  selection,
  onSelect = noop,
  readOnly = false,
  itemWord = 'item',
  intro = introFor(itemWord),
}) => {
  const withParts = useMemo(() => listsParts(lines), [lines])
  const columnsUnder = useMemo(
    () => new Map(lines.map((line) => [line, sharedGridColumns(line.rows)])),
    [lines],
  )
  const renderLine = (
    line: CustomerLine,
    nested: boolean,
    gridColumns?: ReadonlyArray<GridColumn>,
  ): ReactNode => (
    <div key={lineKeyOf(line)}>
      {line.options.length > 0 ? (
        <OptionsLine
          line={line}
          nested={nested}
          withParts={withParts}
          currency={currency}
          readOnly={readOnly}
          chosenKey={chosenOptionOf(line, selection)?.key ?? null}
          onSelect={onSelect}
          gridColumns={gridColumns}
        />
      ) : (
        <NameOnlyLine line={line} />
      )}
      {line.rows.map((row) => renderLine(row, true, columnsUnder.get(line)))}
    </div>
  )
  return (
    <div className="text-sm text-gray-600 dark:text-zinc-100">
      {asksForChoice(lines) ? <p className={`px-3 pb-3 ${MUTED}`}>{intro}</p> : null}
      <div
        className={`${columnsClass(withParts)} border-b border-gray-200 pb-1.5 text-xs font-semibold dark:border-zinc-700 ${MUTED}`}
      >
        <span>Part</span>
        <span>Quantity</span>
        <span>Delivery</span>
        {withParts ? <span>Parts</span> : null}
        <span className="text-right">Total</span>
      </div>
      {lines.map((line) => renderLine(line, false))}
    </div>
  )
}
