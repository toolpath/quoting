# Quotes

The **Dashboard** lists every quote. Find one, start one, tag it or change its status here.

![The Dashboard: two quotes with their parts, machining time, total and status, one row’s status menu open](./images/dashboard.png)

Each row shows the customer, **Quote ID** and tags, how many parts, **Machining** time, **Total
Cost**, the dates and the **Status**. Click a row to open the quote. The row's **⋯** menu has
**Upload parts**, **Tags…** and **Delete**. A quote with no parts yet shows a round **+** to
upload some.

## Find a quote {#find}

- **Search** matches the customer's company name, first name, last name or email, and the Quote
  ID.
- **Tags** shows quotes with any of the tags you tick.
- **Status** has **Not sent** (every quote not yet sent, won or lost), **Sent**, **Won** and
  **Lost**.
- **Customer** shows one customer's quotes.
- **Created** has **Today**, **Last 7 days**, **Last 30 days**, **Last 12 months**, **All time**
  and **Custom range**.

Filters are kept in the page's address, so you can bookmark a filtered list or send it to a
colleague. The arrow keys, Home and End move through the list.

## Start a quote {#new-quote}

1. Click **New Quote**.
2. Fill in what you know. All of it can change later.
   - **Quote ID**: your own number. Leave it blank if you have none.
   - **Due date**: when you want to get the quote out. It is for you; the customer never sees
     it. The date the quote stops taking orders is **Expires**, on the
     [quote document](quote-document.md#expiry-and-addresses).
   - **Estimate profile**: the rates the quote is priced at. See
     [Estimates](settings/estimates.md).
   - **Customer**: pick an **Existing customer**, or choose **New customer** and fill in their
     details. The customer's email is where **Email quote** sends the quote.
3. Click **Create quote**, then [add parts](quote.md#upload).

## Quote status {#status}

Click a quote's status to change it. Each choice says what it does to the parts.

| Choice                 | What it does                                                                                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Back to New**        | Takes every part's approval back and clears Sent, Won or Lost. The plans and estimates are kept.                                                                             |
| **Mark Ready to send** | Approves every part not approved yet.                                                                                                                                        |
| **Mark Sent**          | Records that the quote went out. It emails nothing: the app offers **Open quote** so you can send it from there.                                                             |
| **Mark Won**           | The customer ordered. If a part is offered at more than one quantity or delivery, the app asks **What did the customer order?** so the packing slip lists the right options. |
| **Mark Lost**          | The customer declined. Their link stops taking orders.                                                                                                                       |

::: tip
Any move off New approves every part that is not approved yet, after asking. A part with no
machining times can't be approved this way: estimate it first.
:::

Payments, purchase orders and **Email quote** change the status by themselves. See
[Sent, Won and Lost](quote-document.md#sent-won-lost) and [Statuses](statuses.md#quote-status).

## Tags {#tags}

Tags help you find quotes. They change nothing on the quote, and the customer never sees them.
A new shop starts with **Needs review** and **Expedite**.

- Tag a quote: hover its Quote ID and click **+**, or use the row's **⋯** → **Tags…**, or the
  **Tags** field on the quote's summary. Type a new name to create a tag; pick a colour for it.
- Rename, recolour, reorder or delete tags: **Tags** → **Manage tags…**.

## Import files {#import}

Other programs can send CAD files to the app. One that uses your Toolpath API key puts them
straight into a quote. One that doesn't gives you a link that opens **Import files** over the
Dashboard:

1. Choose **New quote** or **Existing quote**. For a new quote, fill in the Quote ID, due date,
   estimate profile and customer as above. For an existing one, pick it from the open quotes.
2. Add tags if you like.
3. For each file, tick it to import it, and choose **Part** (a CAD file to quote) or **File** (kept
   with the quote's files). Choose its **Process**, **Material**, **Machine** and **Estimate
   profile**.
4. Click **Import**. The quote opens.

An import waits for a day. After that, or once used, its link reads **Import not found**: send
the files again.

## If something looks wrong {#trouble}

- A quote's status won't change: [The revision is read-only](troubleshooting.md#revision-locked).
- A file is refused on import: [A file is refused](troubleshooting.md#upload-refused).
