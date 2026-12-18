# Customers

::: v-pre
The people and companies you quote. A customer is shared by every quote addressed to them, so a
change here shows on all of their quotes.

## Add a customer {#add}

1. Open **Settings** → **Customers**.
2. Press **New customer**. A new row appears.
3. Click a cell to type in it: **Company**, **Contact**, **Email**, **Phone**.
4. For the address, press **Edit details** on the row, fill in **Address**, and press
   **Save customer**.

You can also add a customer while you start a quote (**New customer** in the
[New quote](../quotes.md#new-quote) dialog) or import files.

## What each field changes {#fields}

| Field                  | What it changes                                                                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Company                | The customer's name on the Dashboard, the quote and its documents (`{{customerName}}`). With no company, the person's name is used.                                                                   |
| Contact                | The person you deal with (`{{customerContact}}`). In the table the first word is the first name and the rest the last name; **Edit details** has **First name** and **Last name** as separate fields. |
| Email                  | Where **Email quote** sends the quote (`{{customerEmail}}`). Without one, a quote can't be emailed.                                                                                                   |
| Phone                  | `{{customerPhone}}` in a template.                                                                                                                                                                    |
| Address (Edit details) | **Bill to** on the quote document, PDF and email (`{{customerAddress}}`).                                                                                                                             |

The `{{…}}` names are the [quote values](email-templates.md#values) a template prints.

## Edit or delete a customer {#delete}

Click a cell to change it. To change it from a quote, use the pencil beside **Bill to** on the
quote document: it edits the same customer.

To delete, open the row’s **⋮** menu and choose **Delete**. A customer with quotes can't be
deleted: delete their quotes first
([A setting cannot be deleted](../troubleshooting.md#delete-refused)).

:::
