# Quote Summary

A quote's own page: its customer, its parts and where each one stands.

![Quote Summary: the side panel with the revision, customer, tags, files and stages, and the parts list with its totals and status](./images/quote-light.png)

The side panel holds the revision, the customer and contact, the Quote ID, **Tags**, **Files**,
the dates, and the timeline of stages. The parts list on the right shows each part's profiles,
quantity, costs and **Status**, with **Total machining time**, **Total cost** and **Quote
status** above it. Click a part to open it at its stage.

Editing the contact with the pencil (**Edit Contact**) changes the customer itself, on every quote
for them.

## Add parts {#upload}

1. Click **Upload Part**, or drop CAD files anywhere on the parts list.
2. In the table, choose each file's **Process**, **Material**, **Machine**, **Tool crib**,
   **Stock**, **Rules** and **Estimate profile**. The **All parts** row sets a column for every
   file at once. A process fills in the rest; see [Processes](settings/processes.md).
3. Click **Upload part** (or **Upload N parts**).

Each part's status then reads **Reading the file…**, **Analyzing…** and **Planning…** while
Toolpath works on it. That work is billed to your Toolpath organization. The page updates by
itself while it is open.

The app takes these CAD files, up to 100 MB each: `.step`, `.stp`, `.x_t`, `.x_b`, `.xmt_txt`,
`.xmt_bin`, `.sldprt`, `.catpart`, `.prt`, `.igs`, `.iges`, `.ipt`, `.par`, `.sat`, `.sab` and
`.3dm`. Other files dropped on
the list are refused with **Only CAD files can be added**; add them to the quote's
[files](#quote-files) instead.

::: tip
Fixed box stock can't be chosen at upload. Set it in [Plan Part](plan-part.md#stock) once the part
is read.
:::

## Files with several bodies {#multi-body}

A file with one solid body is one part. A file with several bodies is an assembly: the parts
list shows it as one item with its parts beneath, and the app says "item" where it means the
whole file.

You choose which bodies to quote on the assembly's Plan page, while it is in Plan Part:

- The tree lists **Parts** and **Bodies not quoted**. Tick a body's box to quote it as a part;
  clear it to leave it a body. **Mark all** quotes every body.
- Where one body sits inside another, the inner one is marked for you and cut from the outer one.
- Copies of the same shape are one part, counted. Set how many of each part one assembly has on
  the assembly's [Estimate page](estimate.md#assembly).

A body can also be another part's stock: choose **From body** as that part's
[stock](plan-part.md#stock).

![A file with eight bodies on its Plan page: No part marked, Bodies not quoted with a box for each, and Mark all](./images/multi-body.png)

## The four stages {#stages}

Every part goes through four stages, shown in the timeline on the left:

| Stage           | What you do there                                                                      |
| --------------- | -------------------------------------------------------------------------------------- |
| **Plan Part**   | Choose how the part is machined. See [Plan Part](plan-part.md).                        |
| **Review Plan** | Check the plan Toolpath made for the part. See [Review Plan](review-plan.md).          |
| **Estimate**    | Price the part from its machining times. See [Estimate](estimate.md).                  |
| **Quote**       | Gather approved estimates into one quote. See [The quote document](quote-document.md). |

A part's stage is your choice. When Toolpath finishes its work, the part stays where it is; it
never moves on or gets approved by itself. Once the customer pays or sends a purchase order,
**Invoice** or **Purchase order** joins the timeline. See [Your customer's page](customer-page.md).

## Move parts between stages {#move-parts}

- Drag a part's card in the timeline to another stage.
- Or open its menu: the card's **⋯**, or its status in the parts list. Choose **Move to …** or
  **Back to …**.
- The ring beside the stage you're working on is **Accept all**: it moves every ready part in that
  stage on to the next, and names any it leaves, with why.

A move sends nothing to Toolpath, so it costs nothing, except moving a part on from Plan Part with edits not yet applied: that applies them, as **Apply** does, and can be billed. A move into Quote approves the part's
estimate. If the estimate isn't ready yet, the part moves without it; approve it later with
**Approve estimate** in the part's menu. Moving a part back out of Quote takes its approval back ("Takes its approval back, off
the quote"); on a sent quote the app asks first, because the quote is no longer sent.

A move is refused, with the reason in the menu, while the part is flagged, while its model is
still being read, while it has plan edits not yet applied (moving on from Plan Part applies them instead), or on a
read-only revision.

## Flag a part {#flags}

Flag a part to come back to it: open its status menu and choose **Flag**, then add a note in the
parts list ("Add a note to say what to come back to"). A flagged part can't move to another stage
until you choose **Clear flag**. The **Flagged** filter above the list shows them, and the
Dashboard row counts them.

## Leave a part off the quote {#no-quote}

Choose **No quote** in a part's status menu when you won't make it. It is not priced, not on the
quote document, the PDF or the email, and the customer never sees it. Its flag is cleared.
**Put back on the quote** undoes it. Either way, a sent quote is no longer marked sent.

## Revisions {#revisions}

The revision list at the top of the side panel shows **Revision 1**, **Revision 2** and so on. Only
the newest open revision can change.

**Create new revision** locks the one you're on and starts the next from a copy:

- Copied: the parts with their plans, estimates, counts and quote options; additional charges;
  the estimate profile; how the customer can pay.
- Not copied: the customer note, the Sent mark and approvals. Parts that were in Quote come back in
  Estimate, to approve again.
- The customer link of the old revision stops working: it tells the customer the quote was
  revised. Send them the new link.

A revision is read-only once a newer one replaces it, once the customer has paid, or once you
confirm their purchase order. Sending a quote doesn't lock it. A read-only revision shows a padlock and **View Quote** in place of **Generate Quote**, and a
part's page reads "Read-only · Revision 2", with "paid", "refunded" or "confirmed" after it where
it is one of those. To change it, create a new revision.

## Quote files {#quote-files}

**Files** in the side panel holds anything you want to keep with the quote: drawings, the
customer's email, notes. Click **+** (**Add files**) or drop files there, up to 10 MB each. A
file's menu has **Preview**, **Download**, **Link parts…** (show it beside those parts on the quote
document) and **Delete file**. Files stay in the app: the customer never sees them.

## Estimate settings for this quote {#estimate-settings}

The gear beside **Estimate** in the timeline ("Estimate profile and rates for this quote") opens
**Estimate settings**:

- **Estimate profile**: the rates every part on this quote is priced at, unless a part has a
  profile of its own (the timeline then shows "1 own profile").
- The profile's fields: editing them here changes the profile itself, for every quote that uses
  it.
- **Default line items**: saving them updates the profile, and applies them to this quote.

See [Estimates](settings/estimates.md) for what each rate does.

## If something looks wrong {#trouble}

- A file is refused: [A file is refused](troubleshooting.md#upload-refused).
- **File not read**: [File not read](troubleshooting.md#file-not-read).
- A part stays on Analyzing or Planning: [A part stays on Analyzing or Planning](troubleshooting.md#part-stuck).
- **Calculation failed**, **Analysis failed** or **Update failed**:
  [Calculation failed, Analysis failed or Update failed](troubleshooting.md#part-failed).
- Nothing can change: [The revision is read-only](troubleshooting.md#revision-locked).
