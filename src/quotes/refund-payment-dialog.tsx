import { Dialog } from '@toolpath/ui'
import type { FC } from 'react'

/**
 * Confirming that a customer's payment should go back.
 *
 * Says the whole of it before the press: all the money goes back, the quote is marked lost, and
 * Stripe cannot take the refund back afterwards.
 */
export const RefundPaymentDialog: FC<{ amount: string; customer: string }> = ({
  amount,
  customer,
}) => (
  <Dialog variant="danger">
    <Dialog.Title>Refund {amount}</Dialog.Title>
    <Dialog.Message>
      All of {customer}’s payment goes back to them, and the quote is marked lost. This cannot be
      undone.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Refund payment</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)
