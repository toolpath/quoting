import { CaretDownIcon } from '@phosphor-icons/react'
import { Checkbox, Tooltip, cn } from '@toolpath/ui'
import { useRef, type FC, type ReactNode } from 'react'
import { TOO_MANY_DELIVERIES, type ChecklistItem } from '../offer'
import { BAR_CELL, MUTED, POPOVER, READ_CELL, TICKED_BOX } from './styles'
import { useDismiss } from './use-dismiss'

/**
 * A bar's Delivery cell: the deliveries offered, and under it whatever the cell opens. What it
 * opens stays open while it is worked in, and closes on Escape or a press outside.
 */
export const DeliveryCell: FC<{
  text: string
  /** The deliveries in full, where the cell shortens or truncates them. */
  full: string
  tip?: string | undefined
  editable: boolean
  open: boolean
  label: string
  onOpen: () => void
  onClose: () => void
  children: ReactNode
}> = ({ text, full, tip, editable, open, label, onOpen, onClose, children }) => {
  const cell = useRef<HTMLDivElement>(null)
  useDismiss(cell, open, { onOutside: onClose, onEscape: onClose })
  if (!editable) {
    return (
      <Tooltip tip={full}>
        <span className={READ_CELL}>{text}</span>
      </Tooltip>
    )
  }
  return (
    <div ref={cell} className="relative min-w-0">
      <Tooltip tip={open ? null : (tip ?? `${full} · Deliveries offered · click to change`)}>
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          className={BAR_CELL}
          onClick={open ? onClose : onOpen}
        >
          <span className="min-w-0 flex-1 truncate">{text}</span>
          <CaretDownIcon weight="bold" className={`size-2.5 shrink-0 ${MUTED}`} aria-hidden />
        </button>
      </Tooltip>
      {open ? children : null}
    </div>
  )
}

const ChecklistRow: FC<{ item: ChecklistItem; onToggle: (item: ChecklistItem) => void }> = ({
  item,
  onToggle,
}) => (
  <Tooltip tip={item.disabledReason}>
    <label
      className={cn(
        'flex items-center gap-2 rounded px-2 py-1',
        item.disabled ? MUTED : 'cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800',
      )}
    >
      <Checkbox
        name={`delivery-${item.identity}`}
        aria-label={item.name}
        size="sm"
        checked={item.state === 'ticked'}
        indeterminate={item.state === 'mixed'}
        {...(item.state === 'unticked' ? {} : { className: TICKED_BOX })}
        disabled={item.disabled}
        onChange={() => onToggle(item)}
      />
      <span className="truncate">{item.name}</span>
    </label>
  </Tooltip>
)

/** The delivery checklist: names only, then "+ Custom", then what the assembly's adds under it. */
export const DeliveryChecklist: FC<{
  heading: string
  items: Array<ChecklistItem>
  canAddCustom: boolean
  onToggle: (item: ChecklistItem) => void
  onAddCustom: () => void
  footer?: ReactNode
}> = ({ heading, items, canAddCustom, onToggle, onAddCustom, footer }) => (
  <div role="group" aria-label={heading} className={POPOVER}>
    <div className={`px-2 pb-1 pt-0.5 text-xs ${MUTED}`}>{heading}</div>
    {items.map((item) => (
      <ChecklistRow key={item.identity} item={item} onToggle={onToggle} />
    ))}
    <Tooltip tip={canAddCustom ? null : TOO_MANY_DELIVERIES}>
      <button
        type="button"
        disabled={!canAddCustom}
        onClick={onAddCustom}
        className="w-full rounded px-2 py-1 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 disabled:cursor-not-allowed disabled:text-gray-300 dark:hover:bg-zinc-800 dark:disabled:text-zinc-500"
      >
        + Custom
      </button>
    </Tooltip>
    {footer}
  </div>
)

/** A plain choice inside a Delivery cell's popover: a mode, or a way back from one. */
export const PopoverChoice: FC<{ children: ReactNode; hint?: string; onClick: () => void }> = ({
  children,
  hint,
  onClick,
}) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full flex-col rounded px-2 py-1 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800"
  >
    <span>{children}</span>
    {hint ? <span className={`text-xs ${MUTED}`}>{hint}</span> : null}
  </button>
)
