import { CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react'
import { Tooltip } from '@toolpath/ui'
import { memo, useCallback, useMemo, type FC, type ReactNode } from 'react'
import type { QuoteFileSummary } from '../../api'
import { money } from '../../common/currencies'
import { notMachinedLabel } from '../../common/dfm-flags'
import { MachinedPie } from '../../common/machined-pie'
import {
  addDelivery,
  canAddCustom,
  customChoice,
  deliveryChecklist,
  onlyUnspecified,
  setQuantities,
  toggleDelivery,
  type ChecklistItem,
} from '../offer'
import { roundMoney } from '../quote-pricing'
import { PartFiles } from '../quote-files'
import { DeliveryCell, DeliveryChecklist } from './delivery-checklist'
import { OptionMatrix } from './option-matrix'
import {
  deliveryNames,
  partFigures,
  partTags,
  pricedOptions,
  quantityListText,
  type BarFigures,
  type OptionsPart,
} from './options-view'
import { partEditsFor } from './part-edits'
import { PlainTable } from './plain-table'
import { QtyCell } from './qty-field'
import { BAR, MUTED, NAME_CELL } from './styles'
import type { OfferActions } from './use-part-offers'

export type PopoverKind = 'qty' | 'delivery'

/** What a bar does to the page around it. Stable, so a bar redraws only for its own part. */
export interface TableUi {
  /** Fold or unfold a part. Folding closes what it had open. */
  toggle: (partId: string) => void
  unfold: (partId: string) => void
  toggleAssembly: (assemblyId: string) => void
  /** The page has one Qty field or delivery checklist open at a time. */
  showPopover: (id: string, kind: PopoverKind | null) => void
  /** The page has one details panel open at a time. */
  showDetails: (partId: string, key: string | null) => void
}

/** Price ea. and Total, which fold and unfold the line like its name does. */
export const BarFiguresCells: FC<{ figures: BarFigures; onClick: () => void }> = ({
  figures,
  onClick,
}) => (
  <>
    {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a pointer shortcut only: FoldButton is the line's keyboard target for the same fold */}
    <span className="cursor-pointer truncate text-right tabular-nums" onClick={onClick}>
      {figures.priceEach}
    </span>
    {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a pointer shortcut only: FoldButton is the line's keyboard target for the same fold */}
    <span
      className={`cursor-pointer truncate text-right tabular-nums ${figures.single ? 'font-semibold' : ''}`}
      onClick={onClick}
    >
      {figures.total}
    </span>
  </>
)

/** A line's caret and name: the keyboard target that folds and unfolds it. */
export const FoldButton: FC<{
  name: string
  open: boolean
  onClick: () => void
  icon?: ReactNode
}> = ({ name, open, onClick, icon }) => {
  const Caret = open ? CaretDownIcon : CaretRightIcon
  return (
    <Tooltip tip={name}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onClick}
        className="flex min-w-0 items-center gap-1.5 rounded text-left font-semibold text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-100"
      >
        <Caret weight="bold" className={`size-3 shrink-0 ${MUTED}`} aria-hidden />
        {icon}
        <span className="truncate">{name}</span>
      </button>
    </Tooltip>
  )
}

const NotMachined: FC<{ short: NonNullable<OptionsPart['notMachined']> }> = ({ short }) => (
  <Tooltip tip={`${notMachinedLabel(short.share, short.gaps)}: left out of the price.`}>
    <span
      role="img"
      aria-label={notMachinedLabel(short.share, short.gaps)}
      className="inline-flex shrink-0 print:hidden"
    >
      <MachinedPie share={short.share} gaps={short.gaps} className="size-3.5" />
    </span>
  </Tooltip>
)

interface PartBlockProps {
  part: OptionsPart
  assemblyId: string
  inAssembly: boolean
  /** Its deliveries are its assembly's, set on the parent line. */
  shared: boolean
  currency: string
  locked: boolean
  open: boolean
  popover: PopoverKind | null
  /** The option whose details are open, when it is one of this part's. */
  detailsKey: string | null
  quoteId: string
  files: ReadonlyArray<QuoteFileSummary>
  actions: OfferActions
  ui: TableUi
}

/**
 * One part: its bar (name, Qty, Delivery, Price ea., Total) and, unfolded, its options as a plain
 * table or a matrix. Folded, it draws only the bar.
 */
export const PartBlock: FC<PartBlockProps> = memo(
  ({
    part,
    assemblyId,
    inAssembly,
    shared,
    currency,
    locked,
    open,
    popover,
    detailsKey,
    quoteId,
    files,
    actions,
    ui,
  }) => {
    const { partId, offer, profile } = part
    const format = useCallback((value: number) => money(value, currency), [currency])
    const priced = useMemo(() => pricedOptions({ offer, costs: part.costs }), [offer, part.costs])
    const edits = useMemo(
      () => partEditsFor({ partId, assemblyId, shared, profile, actions }),
      [partId, assemblyId, shared, profile, actions],
    )
    const names = deliveryNames([offer])
    const tags = partTags(part, inAssembly)
    const toggle = () => ui.toggle(partId)
    const closePopover = () => ui.showPopover(partId, null)
    /** Saving from the bar unfolds the part, so what changed is in view. */
    const saved = () => ui.unfold(partId)
    const tick = (item: ChecklistItem) => {
      edits.change((current) => toggleDelivery(current, item, profile))
      saved()
    }
    const addCustom = () => {
      edits.change((current) => addDelivery(current, customChoice(current)))
      saved()
    }
    const saveQuantities = (quantities: Array<number>) => {
      edits.change((current) => setQuantities(current, quantities, profile))
      saved()
      closePopover()
    }
    const assemblyTip = 'Set on the assembly’s line'
    const body = { part, priced, partNre: roundMoney(part.costs?.nre ?? 0), format, locked, edits }

    return (
      <div className="border-b border-gray-100 dark:border-zinc-800">
        <div data-tour="quote-line" className={`${BAR} ${inAssembly ? 'pl-5' : ''}`}>
          <div className={NAME_CELL}>
            <FoldButton name={part.name} open={open} onClick={toggle} />
            {tags ? (
              <span className={`min-w-0 shrink-[100] truncate text-xs ${MUTED}`}>{tags}</span>
            ) : null}
            {part.notMachined ? <NotMachined short={part.notMachined} /> : null}
            {files.some((file) => file.partIds.includes(partId)) ? (
              <PartFiles quoteId={quoteId} partId={partId} files={files} />
            ) : null}
          </div>
          <QtyCell
            text={quantityListText(offer.quantities.map((row) => row.quantity))}
            readTip={inAssembly ? assemblyTip : undefined}
            editable={!locked && !inAssembly}
            open={popover === 'qty'}
            label={`Quantities of ${part.name}`}
            onOpen={() => ui.showPopover(partId, 'qty')}
            onCancel={closePopover}
            onSave={saveQuantities}
          />
          <DeliveryCell
            text={names.short}
            full={names.full}
            editable={!locked && !shared}
            open={popover === 'delivery'}
            label={`Deliveries of ${part.name}`}
            onOpen={() => ui.showPopover(partId, 'delivery')}
            onClose={closePopover}
          >
            <DeliveryChecklist
              heading={`Defaults from ${part.profileName}`}
              items={deliveryChecklist(offer, profile)}
              canAddCustom={canAddCustom(offer)}
              onToggle={tick}
              onAddCustom={addCustom}
            />
          </DeliveryCell>
          <BarFiguresCells figures={partFigures(priced, format)} onClick={toggle} />
        </div>
        {open ? (
          <div className={`pb-3 pt-1 ${inAssembly ? 'pl-10' : 'pl-5'}`}>
            {onlyUnspecified(offer) ? (
              <PlainTable {...body} />
            ) : (
              <OptionMatrix
                {...body}
                detailsKey={detailsKey}
                onDetails={(key) => ui.showDetails(partId, key)}
              />
            )}
          </div>
        ) : null}
      </div>
    )
  },
)
PartBlock.displayName = 'PartBlock'
