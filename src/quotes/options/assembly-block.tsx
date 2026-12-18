import { StackIcon } from '@phosphor-icons/react'
import { Tooltip } from '@toolpath/ui'
import { useCallback, useMemo, type FC } from 'react'
import type { QuoteFileSummary } from '../../api'
import { money } from '../../common/currencies'
import {
  addDeliveryToAssembly,
  alignDeliveries,
  assemblyChecklist,
  canAddCustom,
  customChoice,
  setQuantitiesForAssembly,
  toggleAssemblyDelivery,
  type ChecklistItem,
  type MemberOffers,
} from '../offer'
import { DeliveryCell, DeliveryChecklist, PopoverChoice } from './delivery-checklist'
import {
  assemblyBar,
  membersOf,
  quantityListText,
  sharesDeliveries,
  type OptionsAssembly,
} from './options-view'
import {
  BarFiguresCells,
  FoldButton,
  PartBlock,
  type PopoverKind,
  type TableUi,
} from './part-block'
import { QtyCell } from './qty-field'
import { BAR, MUTED, NAME_CELL, POPOVER } from './styles'
import type { OfferActions } from './use-part-offers'

const SEPARATE_TIP = 'Differing parts show as their own rows; none are hidden'

const NO_OFFERS = (): MemberOffers => ({})

/** What the parent line's Delivery cell opens: the mode question, the checklist, or the way back. */
const AssemblyDelivery: FC<{
  assembly: OptionsAssembly
  actions: OfferActions
  onClose: () => void
}> = ({ assembly, actions, onClose }) => {
  const { id, deliveryMode } = assembly
  const members = membersOf(assembly)
  const perPart = () => {
    actions.changeAssembly(id, NO_OFFERS, 'parts')
    onClose()
  }
  if (deliveryMode === null) {
    return (
      <div role="group" aria-label="Set delivery for" className={POPOVER}>
        <div className={`px-2 pb-1 pt-0.5 text-xs ${MUTED}`}>Set delivery for:</div>
        <PopoverChoice
          hint="One choice, applied to every part"
          onClick={() => actions.chooseMode(id, 'assembly')}
        >
          The whole assembly
        </PopoverChoice>
        <PopoverChoice hint="Each part row gets its own Delivery cell" onClick={perPart}>
          Each part
        </PopoverChoice>
      </div>
    )
  }
  if (deliveryMode === 'parts') {
    return (
      <div role="group" aria-label="Delivery per part" className={POPOVER}>
        <div className="px-2 py-1">Delivery is set on each part, from its own row</div>
        <PopoverChoice
          onClick={() => {
            actions.changeAssembly(id, alignDeliveries, 'assembly')
            onClose()
          }}
        >
          Set for the whole assembly
        </PopoverChoice>
      </div>
    )
  }
  const [lead] = assembly.parts
  return (
    <DeliveryChecklist
      heading={`Every part · defaults from ${lead?.profileName ?? ''}`}
      items={assemblyChecklist(members)}
      canAddCustom={members.every(({ offer }) => canAddCustom(offer))}
      onToggle={(item: ChecklistItem) =>
        actions.changeAssembly(id, (current) => toggleAssemblyDelivery(current, item))
      }
      onAddCustom={() =>
        actions.changeAssembly(id, (current) =>
          current[0] ? addDeliveryToAssembly(current, customChoice(current[0].offer)) : {},
        )
      }
      footer={
        <div className="mt-1 border-t border-gray-100 pt-1 dark:border-zinc-800">
          <PopoverChoice onClick={perPart}>Set delivery on each part instead</PopoverChoice>
        </div>
      }
    />
  )
}

/** A line set to No quote: named, and not offered. */
export const NoQuoteBar: FC<{ name: string }> = ({ name }) => (
  <div className={`${BAR} border-b border-gray-100 dark:border-zinc-800`}>
    <div className="flex min-w-0 items-center gap-2 pl-[18px]">
      <span className="truncate font-semibold text-gray-600 dark:text-zinc-100">{name}</span>
      <span className={`shrink-0 text-xs ${MUTED}`}>No quote</span>
    </div>
    <span className={MUTED}>—</span>
    <span className={MUTED}>—</span>
    <span className={`text-right ${MUTED}`}>—</span>
    <span className={`text-right ${MUTED}`}>—</span>
  </div>
)

export interface OpenState {
  openParts: ReadonlySet<string>
  foldedAssemblies: ReadonlySet<string>
  popover: { id: string; kind: PopoverKind } | null
  details: { partId: string; key: string } | null
}

interface AssemblyBlockProps {
  assembly: OptionsAssembly
  currency: string
  locked: boolean
  state: OpenState
  quoteId: string
  files: ReadonlyArray<QuoteFileSummary>
  actions: OfferActions
  ui: TableUi
}

/** An assembly's parts, each its own block. A part alone ×1 is just that. */
const AssemblyParts: FC<AssemblyBlockProps> = ({ assembly, state, ...shared }) => (
  <>
    {assembly.parts.map((part) => (
      <PartBlock
        key={part.partId}
        part={part}
        assemblyId={assembly.id}
        inAssembly={!assembly.single}
        shared={sharesDeliveries(assembly)}
        open={state.openParts.has(part.partId)}
        popover={state.popover?.id === part.partId ? state.popover.kind : null}
        detailsKey={state.details?.partId === part.partId ? state.details.key : null}
        {...shared}
      />
    ))}
  </>
)

/**
 * One line of the parts list. An assembly gets a parent line over its parts: what the customer is
 * offered for it, its quantities (always set here) and its delivery, or the way to set that per
 * part.
 */
export const AssemblyBlock: FC<AssemblyBlockProps> = (props) => {
  const { assembly, currency, locked, state, actions, ui } = props
  const format = useCallback((value: number) => money(value, currency), [currency])
  /** Priced once for each change to the assembly, not on every fold or popover. */
  const hasBar = !assembly.noQuote && !assembly.single
  const bar = useMemo(
    () => (hasBar ? assemblyBar(assembly, format) : null),
    [assembly, format, hasBar],
  )
  if (assembly.noQuote) {
    return <NoQuoteBar name={assembly.name} />
  }
  if (!bar) {
    return <AssemblyParts {...props} />
  }
  const { id, name } = assembly
  const open = !state.foldedAssemblies.has(id)
  const popover = state.popover?.id === id ? state.popover.kind : null
  const closePopover = () => ui.showPopover(id, null)
  const toggle = () => ui.toggleAssembly(id)
  const perPart = assembly.deliveryMode === 'parts'
  return (
    <div>
      <div
        data-tour="quote-line"
        className={`${BAR} border-b border-gray-100 dark:border-zinc-800`}
      >
        <div className={NAME_CELL}>
          <FoldButton
            name={name}
            open={open}
            onClick={toggle}
            icon={<StackIcon className={`size-3.5 shrink-0 ${MUTED}`} aria-hidden />}
          />
          {bar.tag ? (
            <span className={`min-w-0 shrink-[100] truncate text-xs ${MUTED}`}>{bar.tag}</span>
          ) : null}
          {bar.pricedSeparately.length > 0 ? (
            <Tooltip tip={SEPARATE_TIP}>
              <span className={`truncate text-xs ${MUTED}`}>
                {bar.pricedSeparately.join(', ')} priced separately
              </span>
            </Tooltip>
          ) : null}
        </div>
        <QtyCell
          text={bar.quantities ? quantityListText(bar.quantities) : null}
          readTip={bar.quantities ? undefined : 'Quantities set per part'}
          editable={!locked}
          open={popover === 'qty'}
          label={`Assembly quantities of ${name}. Each part gets quantity × its count`}
          placeholder="10, 50"
          onOpen={() => ui.showPopover(id, 'qty')}
          onCancel={closePopover}
          onSave={(quantities) => {
            actions.changeAssembly(id, (members) => setQuantitiesForAssembly(members, quantities))
            closePopover()
          }}
        />
        <DeliveryCell
          text={perPart ? 'Per part' : bar.deliveries.short}
          full={bar.deliveries.full}
          tip={perPart ? 'Delivery is set on each part · click to change' : undefined}
          editable={!locked}
          open={popover === 'delivery'}
          label={`Deliveries of ${name}`}
          onOpen={() => ui.showPopover(id, 'delivery')}
          onClose={closePopover}
        >
          <AssemblyDelivery assembly={assembly} actions={actions} onClose={closePopover} />
        </DeliveryCell>
        <BarFiguresCells figures={bar.figures} onClick={toggle} />
      </div>
      {open ? <AssemblyParts {...props} /> : null}
    </div>
  )
}
