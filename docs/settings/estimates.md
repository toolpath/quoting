# Estimates

Your rates. Each row is an **estimate profile**: machining rate, setup cost, NRE, feed override,
delivery options, default line items and the email template. Every quote uses one profile, and a
part can use another of its own.

## Set up a profile {#set-up}

1. Open **Settings** → **Estimates**. A new account has one profile, **Default**.
2. Press **New estimate profile** for another, or change **Default**.
3. Click a cell to change it. Prices are in your account's [currency](account.md#currency).
4. For **New quotes start with**, press **Edit delivery options**. For **Default line items**,
   press **Edit default line items**.

Which profile is used:

- A new quote takes the **Estimate profile** chosen in the [New quote](../quotes.md#new-quote)
  dialog. Change it later in the quote's [estimate settings](../quote.md#estimate-settings).
- A part can use its own profile, chosen on its [Estimate](../estimate.md#estimate-profile) page.

Prices are worked out from the profile as it is now. Editing a rate changes the price of every
part that uses the profile, on every quote, except figures you typed over on a part. A paid order
keeps the prices it was paid at.

## What each setting changes {#settings}

The table's columns have short names; the quote's estimate settings dialog uses the longer ones.

| Column (dialog name)       | Unit, new profile            | What it changes                                                                                    |
| -------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------- |
| Name                       | text                         | The name you pick the profile by.                                                                  |
| Machining (Machining rate) | per hour; 150                | The price of machining time. See [Machining rate](#machining-rate).                                |
| Feed override              | 10% to 300%; 100%            | Machining times, before they are priced. See [Feed override](#feed-override).                      |
| Setup (Cost per setup)     | per setup; 150               | A charge for each setup. See [Cost per setup](#cost-per-setup).                                    |
| NRE                        | per part; 0                  | A one-time charge for each part. See [NRE](#nre).                                                  |
| New quotes start with      | delivery options             | The lead times and markups a part's options start with. See [Delivery options](#delivery-options). |
| Default line items         | items                        | Charges added to each part or each quote. See [Default line items](#default-line-items).           |
| Email template             | a template; Default template | The template the quote's PDF, email and customer page use. See [Email template](#email-template).  |

## Machining rate {#machining-rate}

Each setup's machining time is priced at this rate, per piece. The time is Toolpath's cutting time
for each operation, changed by any [rule](rules.md#time-adjustment) that adjusts time and divided
by the [feed override](#feed-override), plus the machine's [tool change time](machines.md#times)
for every change of tool.

## Cost per setup {#cost-per-setup}

One row under **Setup Charges** for each setup of the part's plan. A 3+2 setup counts once, however
many directions it tilts to. It is charged once for the part, however many pieces are made.

## NRE {#nre}

A one-time charge for each part (non-recurring engineering), shown as an **NRE** row under **Other
Items**. It is charged once however many pieces are made, and option markups and discounts leave it
alone. At 0 there is no row.

## Feed override {#feed-override}

Divides every operation's machining time before it is priced: 200% halves the times, 50% doubles
them. It changes time and price only, not Toolpath's toolpaths. Use it when your machines run faster
or slower than Toolpath's times. A part can have its own on its
[Estimate](../estimate.md#feed-override) page.

## Delivery options {#delivery-options}

The lead times a part's options are offered at, and the markup each one adds. Press **Edit delivery
options** in the **New quotes start with** column.

- **Use default delivery options** off (a new profile's setting): new quotes start at **Unspecified
  lead time**, which shows the customer no days. The quote's delivery checklist offers the built-in
  Standard (15 days), Rush (10), Expedite (5) and Custom (20), all with no markup.
- **Use default delivery options** on: your list, with columns **On**, **Name**, **Default lead
  time** (business days, 1 to 365) and **Default markup** (−100% to 1000%). Press **Delivery
  option** to add one. Ticked (**On**) options go on every new quote that uses the profile;
  unticked ones are offered in the quote's delivery checklist. Up to 8 options, 6 of them ticked.
  Switched on for the first time, the list holds Standard (15 days, ticked), Rush (10 days, +25%)
  and Expedite (5 days, +50%).

A quote copies the lead time and markup the first time a part's options are saved; after that,
editing the profile does not change it. Markup applies to everything on the part except NRE. See
[Quantities and deliveries](../quote-document.md#quantities-and-deliveries).

## Default line items {#default-line-items}

Charges you add to every job, such as deburring or packing. Press **Edit default line items**, then
**Add line item** for each: **Item** (its name), **Amount**, and **Apply to**:

- **Each part**: a row under **Other Items** on every part's estimate, charged for each piece.
- **Entire job**: a row in the quote's [Additional charges](../quote-document.md#additional-charges),
  charged once. It is added when a quote is made with this profile, or switched to it.

Press **Save line items**. Up to 50 items.

## Email template {#email-template}

Which [email template](email-templates.md) the quote's PDF, email and customer page use. **Default
template** means whichever template is marked default. You can pick another template when you export.
