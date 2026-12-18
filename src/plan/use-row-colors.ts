import { useCallback, useEffect, useRef, useState } from 'react'
import { setRowColor } from '../api'
import { readRowColors, type RowColor } from '../common/direction-colors'
import { withPickMove, type PickMove } from './row-colors'

/**
 * The colours picked for a part's rows (`parts.rowColors`), as the page shows them, and how one is
 * saved. Saves go one after another, each shown at once: the page shows the server's last answer
 * with the changes still on their way made over it, so a slow answer never undoes a later pick,
 * and a refused save takes back its own change alone. Read again as the part's own change.
 */
export const useRowColors = (
  partId: string,
  stored: unknown,
  refuse: (message: string) => void,
): { rowColors: Array<RowColor>; saveRowColor: (change: PickMove) => void } => {
  // Read as the server reads them: what is not a row and a colour is dropped.
  const saved = JSON.stringify(readRowColors(stored))
  /** The server's last word on the part's colours. */
  const confirmed = useRef<Array<RowColor>>(readRowColors(JSON.parse(saved)))
  /** The changes sent and not answered yet, in the order sent. */
  const pending = useRef<Array<PickMove>>([])
  const queue = useRef<Promise<void>>(Promise.resolve())
  const [rowColors, setRowColors] = useState<Array<RowColor>>(() =>
    readRowColors(JSON.parse(saved)),
  )
  useEffect(() => {
    confirmed.current = readRowColors(JSON.parse(saved))
    setRowColors(pending.current.reduce(withPickMove, confirmed.current))
  }, [saved])
  const refuseRef = useRef(refuse)
  useEffect(() => {
    refuseRef.current = refuse
  })
  const saveRowColor = useCallback(
    (change: PickMove) => {
      pending.current = [...pending.current, change]
      setRowColors(pending.current.reduce(withPickMove, confirmed.current))
      const settle = () => {
        pending.current = pending.current.filter((each) => each !== change)
        setRowColors(pending.current.reduce(withPickMove, confirmed.current))
      }
      queue.current = queue.current.then(() =>
        setRowColor(partId, change.row, change.color, change.from).then(
          (answer) => {
            confirmed.current = answer.rowColors
            settle()
          },
          (err: unknown) => {
            settle()
            refuseRef.current(err instanceof Error ? err.message : 'The colour could not be saved.')
          },
        ),
      )
    },
    [partId],
  )
  return { rowColors, saveRowColor }
}
