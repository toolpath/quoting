import { Popover } from '@base-ui/react/popover'
import type { FC, ReactNode } from 'react'
import { dropdownProps } from './modal'

/**
 * A button that opens a control of several fields in a popover — a crib, a stock, a list of rule
 * sets — named for what it sets ("Tool crib for a.step: Default tools. Change") and its popup for
 * the same. Inside a `Modal` it is an open dropdown, so a press outside closes only it.
 */
export const FieldPopover: FC<{
  /** What it sets: "Tool crib for a.step", or "Rules". */
  name: string
  /** What it is set to, as its face says it. */
  label: string
  triggerClassName: string
  disabled: boolean
  /** The closed face. */
  face: ReactNode
  /** The popup's width, where its content needs other than the default. */
  popupClassName?: string
  children: ReactNode
}> = ({ name, label, triggerClassName, disabled, face, popupClassName = 'w-80', children }) => (
  <Popover.Root>
    <Popover.Trigger
      nativeButton
      disabled={disabled}
      render={
        <button
          type="button"
          aria-label={`${name}: ${label}. Change`}
          title={label}
          className={triggerClassName}
        />
      }
    >
      {face}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="z-50 outline-none" side="bottom" align="start" sideOffset={4}>
        <Popover.Popup
          {...dropdownProps}
          aria-label={name}
          className={`${popupClassName} max-w-[calc(100vw-2rem)] rounded-md border border-gray-200 bg-white p-3 shadow-lg outline-none dark:border-zinc-800 dark:bg-zinc-900`}
        >
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
)
