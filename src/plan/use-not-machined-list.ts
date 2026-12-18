import { useState } from 'react'

/**
 * The Not machined list's own state: whether it is open, and the faces under the pointer in it.
 * Which row is open is not kept: it is the row of the page's selected feature.
 */
export const useNotMachinedList = () => {
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState<ReadonlyArray<number> | null>(null)
  return {
    open,
    show: () => setOpen(true),
    close: () => {
      setOpen(false)
      setHover(null)
    },
    hover,
    setHover,
  }
}
