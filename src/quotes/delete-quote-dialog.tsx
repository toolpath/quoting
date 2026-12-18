import { Dialog } from '@toolpath/ui'
import type { FC } from 'react'

/**
 * Confirming that a quote should go.
 *
 * Names what goes with it, because "delete quote" understates it: every revision, part and
 * estimate underneath is destroyed too. The customer is not, and saying so is the difference
 * between deleting a job and appearing to delete the company that asked for it.
 */
export const DeleteQuoteDialog: FC<{ reference: string | null; customer: string }> = ({
  reference,
  customer,
}) => (
  <Dialog variant="danger">
    <Dialog.Title>Delete {reference ? `“${reference}”` : 'this quote'}</Dialog.Title>
    <Dialog.Message>
      Every revision, part and estimate on this quote for {customer} is deleted with it. The
      customer is kept. This cannot be undone.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Delete quote</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)
