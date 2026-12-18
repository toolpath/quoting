import { DOUBLE_TAP_MS, type PartPick } from '@toolpath/viewer'
import { useEffect, useRef } from 'react'

/**
 * A click on the part that waits to see whether it is half of a double click.
 *
 * A double click only moves the centre of rotation — the viewer does that itself — so neither of
 * its clicks may pin, select or turn anything. The viewer reports a pick on each click and marks
 * the second `doubled`; the first is held here for the double-click window and dropped when its
 * second arrives. A right click cannot start a double click, so it is not held.
 */
export const useSingleClick = (
  onClick: ((pick: PartPick) => void) | undefined,
): ((pick: PartPick) => void) | undefined => {
  // The handler as it is when the wait ends: the page may have drawn again in the meantime.
  const latest = useRef(onClick)
  useEffect(() => {
    latest.current = onClick
  })
  const pending = useRef<{ pick: PartPick; timer: ReturnType<typeof setTimeout> } | null>(null)
  const drop = () => {
    if (pending.current) {
      clearTimeout(pending.current.timer)
      pending.current = null
    }
  }
  const flush = () => {
    const held = pending.current
    drop()
    if (held) {
      latest.current?.(held.pick)
    }
  }
  useEffect(() => drop, [])
  if (!onClick) {
    return undefined
  }
  return (pick) => {
    if (pick.doubled) {
      drop()
      return
    }
    // A click somewhere else is not the second of a pair: the one held lands first.
    flush()
    if (pick.modifiers.secondary) {
      latest.current?.(pick)
      return
    }
    pending.current = { pick, timer: setTimeout(flush, DOUBLE_TAP_MS) }
  }
}
