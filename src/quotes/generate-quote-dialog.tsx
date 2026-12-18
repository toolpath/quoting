import { Dialog } from '@toolpath/ui'
import type { FC } from 'react'
import { itemCount, type ItemWord } from './assembly-rows'

/**
 * Asked when the quote is generated with parts not signed off. It can be — a quote may go out ahead
 * of the last check — but somebody should know they are building it on figures nobody stood behind.
 * Null `count` is a list under a search, which cannot say how many; it says some instead. Counted
 * by assembly: said as parts while every one is a part alone ×1, as items otherwise (`word`).
 */
export const GenerateQuoteDialog: FC<{ count: number | null; word?: ItemWord }> = ({
  count,
  word = 'part',
}) => (
  <Dialog variant="success">
    <Dialog.Title>{`Not every ${word} is approved`}</Dialog.Title>
    <Dialog.Message>
      {count === null
        ? `Some ${word}s on this quote are not approved yet.`
        : count === 1
          ? `One ${word} on this quote is not approved yet.`
          : `${itemCount(count, word)} on this quote are not approved yet.`}{' '}
      The quote is built from their estimates as they stand, and a part without machining times
      cannot be priced. {word === 'part' ? 'Parts' : 'Items'} set to No quote are left off.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Generate anyway</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)
