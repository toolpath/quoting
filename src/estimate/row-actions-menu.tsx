import { DotsThreeIcon } from '@phosphor-icons/react'
import { IconButton, Menu } from '@toolpath/ui'
import type { FC } from 'react'

/**
 * What can be done to an estimate row other than the four groups, as the legacy estimate's row
 * menu offered it. Move up and Move down are how a row is moved from the keyboard; its drag handle is
 * for the pointer.
 */
export const RowActionsMenu: FC<{
  name: string
  /** `$/qty` or `$/hr`: what Convert switches the row to. Null where it cannot switch. */
  convertTo: string | null
  onDuplicate: () => void
  onAddChild: () => void
  onConvert: () => void
  /**
   * Null at the first, or last, place among its siblings, and where `canMoveUnder` refuses its
   * own parent: a hand-added line left at the top level moves only by dragging it under a row.
   */
  onMoveUp: (() => void) | null
  onMoveDown: (() => void) | null
  /** Null on a line the analysis gave, which is switched off rather than deleted. */
  onDelete: (() => void) | null
}> = ({ name, convertTo, onDuplicate, onAddChild, onConvert, onMoveUp, onMoveDown, onDelete }) => (
  <Menu>
    <Menu.Trigger
      nativeButton
      render={
        <IconButton variant="muted" aria-label={`Actions for ${name}`}>
          <DotsThreeIcon weight="bold" aria-hidden />
        </IconButton>
      }
    />
    <Menu.Popover>
      <Menu.Item onClick={onDuplicate}>Duplicate</Menu.Item>
      <Menu.Item onClick={onAddChild}>Add child</Menu.Item>
      {convertTo ? <Menu.Item onClick={onConvert}>Convert to {convertTo}</Menu.Item> : null}
      <Menu.Item disabled={!onMoveUp} onClick={onMoveUp ?? undefined}>
        Move up
      </Menu.Item>
      <Menu.Item disabled={!onMoveDown} onClick={onMoveDown ?? undefined}>
        Move down
      </Menu.Item>
      {onDelete ? (
        <Menu.Item variant="danger" onClick={onDelete}>
          Delete
        </Menu.Item>
      ) : null}
    </Menu.Popover>
  </Menu>
)
