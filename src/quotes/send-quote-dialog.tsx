import { Dialog } from '@toolpath/ui'
import type { FC } from 'react'

/**
 * Confirming that a quote should be emailed to its customer.
 *
 * Names the address, because Send is outward-facing: the difference between a quote going to the
 * right customer and to whoever was last on file is worth a glance before it leaves. Says the quote
 * is marked sent too, so the status change is not a surprise afterwards.
 */
export const SendQuoteDialog: FC<{ reference: string | null; email: string }> = ({
  reference,
  email,
}) => (
  <Dialog variant="success">
    <Dialog.Title>Send {reference ? `“${reference}”` : 'this quote'}</Dialog.Title>
    <Dialog.Message>
      The previewed email and a PDF of the quote will be sent to {email}. The quote will be marked
      as sent.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Send quote</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)
