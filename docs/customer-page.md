# Your customer's page

The page your [customer link](quote-document.md#customer-link) opens. Your customer doesn't sign
in: the link opens this one revision of this one quote, and nothing else.

![The customer's page: the quote with its From, Bill to and part, a Download PDF button, and a place to send a purchase order](./images/workflow-pay.png)

## How a customer orders {#ordering}

The customer sees your logo and business name, the quote's ID, dates and addresses, each part or
assembly with the options you offer, your additional charges and your customer note. They never see
your costs, discounts, markups or a price per piece.

1. They pick one option for each line. The total follows.
2. They order the way you allowed under **Customer can pay by**:
   - **Card**: **Pay** with the total opens a card payment. Card details go to Stripe, never to the
     app. The page reads "Confirming your payment…", then shows a receipt.
   - **Purchase order**: **Send a purchase order** takes one PDF, up to 10 MB.
3. **Download PDF** saves a copy of the quote.

When a payment or purchase order arrives, the app emails your business address (see
[Account Settings](settings/account.md#business)), if your copy of the app can send email.

A card payment marks the quote **Won** and closes the revision to changes. If the quote changed
while the customer was paying, or was already paid, the app refunds them in full and tells them so.

What the customer sees when they can't order:

| The page says                                                                    | Why                                                                                                                                           |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| "This quote has expired."                                                        | Past its **Expires** date. A purchase order sent in time still stands.                                                                        |
| "This quote has been revised since this link was sent. Ask for the current one." | You created a new revision. Send the new link.                                                                                                |
| "This quote is no longer open."                                                  | You marked it **Lost**.                                                                                                                       |
| "This quote is being updated and cannot be paid right now."                      | A part is not approved. Approve it, or set it to No quote.                                                                                    |
| "Online payment is not available for this quote."                                | Card payments aren't set up, or you already confirmed their purchase order. Where you allow purchase orders, the customer can still send one. |
| "Your payment for this quote has been refunded in full."                         | You refunded it.                                                                                                                              |
| "Payment link not valid"                                                         | The link is wrong or cut short. Copy it again.                                                                                                |

## Purchase orders {#purchase-orders}

1. When a customer sends one, the quote is marked **Sent**, and **Purchase order** appears in the
   quote's timeline.
2. Open **Purchase order** to read the PDF. **Download purchase order** saves it.
3. Click **Confirm order**. The quote is marked **Won**, and the revision is locked at these
   prices.

**Remove purchase order** deletes the file instead. While the revision is still open, the
customer's link lets them send another, which they can't while one is kept. If **Confirm order** is
refused, see [Confirm order is refused](troubleshooting.md#confirm-refused).

To change an order after you confirm it, create a [new revision](quote.md#revisions).

## Invoices and refunds {#refunds}

Once a customer pays by card, **Invoice** appears in the quote's timeline. It shows the paid lines.

To give the money back, open **Invoice** and click **Refund**, then **Refund payment**. All of the
payment goes back to the customer, and the quote is marked **Lost**. This can't be undone. The
revision stays closed; to quote again, create a [new revision](quote.md#revisions).

## If something looks wrong {#trouble}

- The customer sees "Online payment is not available for this quote":
  [Online payment is not available for this quote](troubleshooting.md#customer-cant-pay).
- The link doesn't open for the customer: [The customer link does not open](troubleshooting.md#customer-link).
- You can't offer card payments: [Set up payments to take cards](troubleshooting.md#take-cards).
