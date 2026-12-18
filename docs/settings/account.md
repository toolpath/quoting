# Account Settings

::: v-pre
Who your business is, and the currency you quote in. Open **Settings**, then **Account Settings**.

## Set it up {#set-up}

1. Open **Settings** → **Account Settings**.
2. Fill in **Business name**, **Address** and **Email**.
3. Choose your **Currency**, and your **Country**.
4. Press **Save**. The button reads **Saved** when it is done.

The same form opens from a quote: the pencil beside **From** on the
[quote document](../quote-document.md#expiry-and-addresses) opens it as the **Business** dialog.

## Your business {#business}

| Field         | What it changes                                                                                                                                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Business name | Heads every quote: the **From** block of the quote document, the PDF and the email (`{{senderName}}`), the packing slip, and your [customer's page](../customer-page.md).                                               |
| Address       | Printed under the name in the same places (`{{senderAddress}}`).                                                                                                                                                        |
| Email         | Where the app tells you that a customer paid or sent a purchase order. Left empty, the **Contact email** of [Email Templates](email-templates.md#brand-kit) is used. Quotes print that **Contact email**, not this one. |

## Currency {#currency}

Every rate, material price, charge and total is in this currency, and customers pay in it. An
account has one currency. Changing it changes the symbol only, not the numbers: retype your
[rates](estimates.md) and [material prices](materials.md#price) in the new currency.

## Country {#country}

On [Toolpath's hosted app](../hosted.md#payments), the country is where your Stripe payment
account is opened: saving the form with a country opens it. Once the account exists the country is
greyed out, because Stripe can't move an account to another country.

In a copy you run yourself, the country is only kept with your details.

:::
