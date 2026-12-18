import { Dialog } from '@toolpath/ui'
import type { FC } from 'react'

/**
 * Confirming that a customer should go.
 *
 * Passed to `Dialog.useDialog().confirm`, which resolves true or false — so this is markup rather
 * than a component with its own state, and the deleting happens where the answer arrives.
 *
 * It does not promise the delete will work: a customer with quotes is refused by the server, and
 * saying so here would mean counting their quotes to find out. The refusal arrives as a message
 * naming how many are in the way, which is the more useful answer anyway.
 */
export const DeleteCustomerDialog: FC<{ name: string }> = ({ name }) => (
  <Dialog variant="danger">
    <Dialog.Title>Delete “{name}”</Dialog.Title>
    <Dialog.Message>
      They will be removed from your customer list. A customer with quotes addressed to them cannot
      be deleted. This cannot be undone.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Delete customer</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)
