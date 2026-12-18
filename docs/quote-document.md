# The quote document

Build what the customer gets: the options you offer for each part, any charges for the order, and
a note. Then send it. Open it with **Generate Quote** on the quote's summary, or the **Quote** stage
in the timeline.

![The quote document: the header with Quote ID, dates, From and Bill to; a part with its Qty, Delivery and option figures; Additional charges and the Customer note; Customer link, Preview as customer, Export and Mark as Sent at the top](./images/workflow-quote.png)

## Parts and options {#options}

The document has a line for each part or assembly on the quote, under **Parts**, **Qty**,
**Delivery**, **Price ea.** and **Total**. Parts set to [No quote](quote.md#no-quote) are left off.

Click a part's name to open its options: one row for each quantity and delivery you offer, with
the price split into **Material**, **Machining**, **Setup**, **Other** and **NRE**, then **Price
ea.** and **Total**.

When a line offers more than one option, the PDF and email read "· choose one" after its name, and
the PDF, email and CSV have no grand total: the customer picks one option for each line.

## Quantities and deliveries {#quantities-and-deliveries}

- Click **Qty** and type the quantities to offer, separated by commas, for example `10, 50, 100`.
  Press Enter to save, Escape to cancel. Up to 10.
- Click **Delivery** and tick the lead times to offer, or add one with **+ Custom**. Up to 6.

Each quantity is offered at each delivery: 2 quantities and 3 deliveries make 6 options. To drop
one option, use its **Stop offering**; an empty cell offers it again.

A part starts with the deliveries ticked in its estimate profile's
[Delivery options](settings/estimates.md#delivery-options), or **Unspecified lead time** when
there are none. With Unspecified lead time, the customer sees no lead time.

On an assembly's line, the quantities are numbers of assemblies: each part gets that quantity × its
count. Its deliveries are set once for the whole assembly, or on each part with **Set delivery on
each part instead**.

## Price an option {#price-an-option}

Click any figure to type over it. Typed figures turn blue; clear one to go back to the calculated or
default value.

| Figure                                                     | What it changes                                                                             |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Discount (**% off**, one per quantity)                     | Takes a percentage off the machining cost only.                                             |
| Markup (on each option, starting at its delivery's markup) | Adds a percentage to everything except NRE. Type a minus for a reduction.                   |
| Lead time (one per delivery)                               | The business days the customer sees for that delivery.                                      |
| **NRE**                                                    | A one-time charge for the part, the same whatever the quantity. Typed for that option only. |
| **Total**                                                  | The option's price, typed outright.                                                         |

How the price grows with quantity: material and machining are per piece, setups and other
per-run costs are charged once, and NRE once per part.

If you type a total and the estimate changes later, a warning marks it ("Estimate changed since
typed"). Retype it or clear it.

Each option takes a **Note to customer**, up to 280 characters, for example "Includes first-article
inspection". The customer sees it beside that option.

## Additional charges {#additional-charges}

**Additional charges** are charged once for the whole order: shipping, fees, tooling. Click **+ Line
item** and fill in **Item**, **Price ea.** and **Qty**.

Default line items set to **Entire job** in the estimate profile are added here when the quote is
created, and again when its profile changes. See
[Default line items](settings/estimates.md#default-line-items).

## Customer note {#customer-note}

A message for the customer. It shows on their link. The PDF and the email show it where your
template has `{{note}}`; the starting template doesn't, so add it in
[Email Templates](settings/email-templates.md#values) if you want it there. The note is saved when
you click away. A new revision starts with an empty note.

## Expiry and addresses {#expiry-and-addresses}

Point at **Expires**, **From** or **Bill to** for its pencil.

- **Expires**: the last day the customer can order. A new quote expires 7 days after it was
  created. Clear it for **Never**. After that day, the customer's link takes no payment and no
  purchase order; one sent before then still stands.
- **From**: your business name and address, from [Account Settings](settings/account.md#business).
  Editing it here changes it on every quote.
- **Bill to**: the customer. Editing it here changes the customer on every quote for them.

## Customer link {#customer-link}

The customer's own page, where they pick their options and order. See
[Your customer's page](customer-page.md).

1. Click **Customer link**. It is greyed out until every part is in Quote ("Move every part to
   Quote first", or "item" once the quote has an assembly).
2. Under **Customer can pay by**, tick **Card**, **Purchase order** or both. One must stay ticked.
3. Click **Copy** and send the link to your customer yourself. **Open as the customer →** opens it.

Copying the link sends nothing and doesn't mark the quote sent. Click
[Mark as Sent](#mark-as-sent) once you've sent it.

**Card** needs card payments set up. On your own copy of the app, that is your Stripe keys: see
[Configuration](configuration.md). On Toolpath's hosted app, click **Set up payments**: see
[Set up payments](hosted.md#payments). Until then, the link takes purchase orders only.

**Preview as customer** shows the options as the customer link does. **Back to editing** returns.

## Export {#export}

| Export           | What you get                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Export PDF**   | The quote as a PDF. Choose a template, check the preview, and click **Download PDF**. **Manage templates** edits them.                                                                                              |
| **Email quote**  | Emails the quote and its PDF to the customer's email address, and marks the quote sent. Where email isn't set up, it says so and sends nothing ([The email never arrived](troubleshooting.md#email-not-delivered)). |
| **Export CSV**   | Every option and charge, as a spreadsheet.                                                                                                                                                                          |
| **Packing slip** | Once the quote is Won: the options the customer ordered, with no prices. Choose **By shipment** (a page for each lead time) or **All together**.                                                                    |

To email a quote:

1. Click **Export** → **Email quote**. **To** is the customer's email; **Subject** and **Message**
   come from the email template of the quote's estimate profile.
2. Click **Preview PDF** to check the attachment if you like.
3. Click **Send email**, then **Send quote** to confirm.

Email quote needs every part approved and a customer email address. It is greyed out once the
customer has paid. To change the wording, edit the template in
[Email Templates](settings/email-templates.md).

The customer never sees your costs or how you got to a price: no material, machining or setup
lines, discounts, markups or price per piece. The PDF, the email and the customer's page show each
option's quantity, delivery and total, and your notes.

## Mark as Sent {#mark-as-sent}

**Mark as Sent** records that you sent the quote another way: a PDF from your own email, a link in
a message, a printout. It emails nothing. It is greyed out until every part is in Quote. Once
marked, the button reads **Sent**.

## Sent, Won and Lost {#sent-won-lost}

| Status   | Set by                                                                                                                | Cleared by                                                                                                                                                                         |
| -------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sent** | **Email quote**; **Mark as Sent**; **Mark Sent** in the status menu; the customer paying or sending a purchase order. | **Back to New**; a change to what is offered, such as moving a part out of Quote, adding, deleting or leaving out a part, or new machining times. The app asks first where it can. |
| **Won**  | The customer paying by card; you confirming their purchase order; **Mark Won** in the status menu.                    | **Back to New** (not once paid or confirmed).                                                                                                                                      |
| **Lost** | **Mark Lost** in the status menu; refunding the customer's payment.                                                   | **Back to New** (not after a refund).                                                                                                                                              |

The changes that clear Sent also clear a Won or Lost you set by hand. Changing options, charges,
the note or the expiry keeps the status as it is. See
[Statuses](statuses.md#quote-status) for every status.

## If something looks wrong {#trouble}

- A send or export button is greyed out: [A send or export button is greyed out](troubleshooting.md#cant-send).
- The email never arrived: [The email never arrived](troubleshooting.md#email-not-delivered).
- The email couldn't be sent: [The email could not be sent](troubleshooting.md#email-failed).
- "Set up payments to take cards": [Set up payments to take cards](troubleshooting.md#take-cards).
- The customer link doesn't open: [The customer link does not open](troubleshooting.md#customer-link).
- Nothing can change: [The revision is read-only](troubleshooting.md#revision-locked).
