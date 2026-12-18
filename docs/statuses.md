# Statuses

Every status a part, a quote or a revision can show, what it means and what sets it.

## Part stages {#part-stages}

A part's stage is where you put it. Toolpath finishing its work never moves a part or approves it.

| Stage           | Means                                                         | Moves on with                                  |
| --------------- | ------------------------------------------------------------- | ---------------------------------------------- |
| **Plan Part**   | You say how the part is machined. Every new part starts here. | **Apply**, or **Review** with nothing to apply |
| **Review Plan** | You check Toolpath's plan.                                    | **Approve Plan**                               |
| **Estimate**    | You price the part.                                           | **Confirm estimate**                           |
| **Quote**       | The part's estimate is approved and on the quote.             | **Generate Quote** opens the quote document    |

You can also drag a part's card or use its menu to move it to any stage. See
[Move parts between stages](quote.md#move-parts).

## Part states {#part-states}

While Toolpath works on a part, or when something went wrong, the part's status shows it in place
of the stage. **Try again** is in the part's status menu where it is offered.

| Status                       | Means                                                                                           | Try again                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **Reading the file…**        | Toolpath is reading the uploaded file for its solid bodies.                                     | No                                          |
| **File not read**            | Toolpath couldn't read the file.                                                                | Yes                                         |
| **Analyzing…**               | Toolpath is reading the part's model.                                                           | No                                          |
| **Analysis failed**          | Toolpath couldn't read the model.                                                               | Yes, unless the message says what to change |
| **Planning…**                | Toolpath is planning the part for the first time.                                               | No                                          |
| **Calculating times…**       | The plan is made; its machining times are on their way.                                         | No                                          |
| **Calculation failed**       | Toolpath couldn't plan the part. It has no price.                                               | Yes, unless the message says what to change |
| **Unavailable**              | Toolpath no longer has the part's plan.                                                         | Yes                                         |
| (the stage name)             | Planned and priced.                                                                             | No                                          |
| (the stage name, with a dot) | The plan changed since the estimate was made ("Plan changed since the estimate was generated"). | No                                          |
| **Updating…**                | Toolpath is planning the changed plan. The last price stands until it lands.                    | No                                          |
| **Update failed**            | Toolpath refused the changed plan. The last price stands.                                       | Yes, unless the message says what to change |

**Try again** sends the part to Toolpath again, and Toolpath bills it as a new request. A plan the
app refused before sending it, such as a setup beyond its machine's tilt, costs nothing to try
again once you've changed the setting. Where
Toolpath said the same request can only fail again, there is no Try again: the message says what
to change instead, usually in [Plan Part](plan-part.md). See
[Troubleshooting](troubleshooting.md#part-failed).

Other marks on a part's row:

| Shows                             | Means                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Flagged**                       | Flagged to come back to. It can't move stage until the flag is cleared. See [Flag a part](quote.md#flags).    |
| **No quote**                      | Left off the quote: not priced, and not on any document. See [Leave a part off the quote](quote.md#no-quote). |
| **Not made**                      | Counted 0 per assembly: not priced, planned or quoted. See [An assembly's estimate](estimate.md#assembly).    |
| **Not quoted**                    | A body of a file that isn't marked as a part. See [Files with several bodies](quote.md#multi-body).           |
| **No part marked — choose parts** | A file with no body marked as a part yet: nothing of it is quoted.                                            |
| **Saving…**                       | A change to the part is being saved.                                                                          |

## Quote status {#quote-status}

A quote's status follows from its parts and what happened to it. It shows on the Dashboard and on
the quote's summary.

| Status            | Means                                                                            | Set by                                                                                            |
| ----------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| **New**           | Not every part on the quote is approved yet (parts set to No quote don't count). | Any part not approved; **Back to New**                                                            |
| **Ready to send** | Every part is approved, and the quote isn't sent yet.                            | Approving the last part; **Mark Ready to send**                                                   |
| **Sent**          | The quote went to the customer.                                                  | **Email quote**; **Mark as Sent**; **Mark Sent**; the customer paying or sending a purchase order |
| **Won**           | The customer ordered.                                                            | A card payment; **Confirm order** on their purchase order; **Mark Won**                           |
| **Lost**          | The customer declined, or you refunded them.                                     | **Mark Lost**; **Refund**                                                                         |

A quote stops being Sent, Won or Lost when what it offers changes: a part moved out of Quote,
added, deleted or left off, or new machining times. The app asks first where it can. Changing
options, charges, the note or the expiry keeps it as it is. See
[Sent, Won and Lost](quote-document.md#sent-won-lost).

## Revisions {#revision-states}

| State     | Means                                                                              | Can change? |
| --------- | ---------------------------------------------------------------------------------- | ----------- |
| Open      | The newest revision, not ordered.                                                  | Yes         |
| Locked    | A newer revision replaced it. Its customer link tells the customer it was revised. | No          |
| Paid      | The customer paid by card.                                                         | No          |
| Confirmed | You confirmed the customer's purchase order.                                       | No          |
| Refunded  | You refunded the payment. It stays closed.                                         | No          |

A closed revision shows a padlock and, on a part's page, "Read-only · Revision 2" (with "paid",
"confirmed" or "refunded" after it where it is one of those). You can
always create a new revision from it. See [Revisions](quote.md#revisions).
