# Estimate

Price the part from its machining times. Every figure here can be typed over.

![The Estimate page: the strip with Total, Machining, Quantity, Feed override and Estimate profile, and the table of Machining Time by setup, Materials, Setup Charges and Other Items, with one price typed over in blue](./images/estimate.png)

The strip on top shows the **Total** for the quantity (and each), the **Machining** time, the
**Material** and **Stock** size, links to the **Program** and **Tools**, and the settings below.
The table under it builds the price in four groups: **Machining Time** (a row per setup, opening to
its operations), **Materials**, **Setup Charges** and **Other Items**.

## Quantity {#quantity}

How many pieces you price. The costs in the table are for the whole run:

- Material grows with the quantity.
- Setup charges are paid once, however many pieces.
- Machining time grows with the quantity.

The quote document starts the part's options at this quantity. Once you change the quantities on
the quote document, it keeps its own.

## Feed override {#feed-override}

Speeds up or slows down the machining time, from 10 % to 300 %. At 100 % nothing changes; at 200 %
machining time is halved, and so is its cost. It changes the time and the price, not the
toolpaths. It starts at the estimate profile's value; a value of the part's own shows in blue, with
**Reset to profile** beside it. See [Feed override](settings/estimates.md#feed-override).

## Estimate profile {#estimate-profile}

The rates the part is priced at. **(quote's)** after a name means the quote's profile, set in the
quote's [Estimate settings](quote.md#estimate-settings). Pick another to give this part a profile
of its own. See [Estimates](settings/estimates.md) for what each rate does.

## Change a figure {#change-a-figure}

1. Click a figure in the table: a time, quantity, price or total.
2. Type the new value and press Enter.

Typed figures turn blue and stay when Toolpath plans the part again. Clear a figure to get the
calculated value back.

The group rows take a rate for the whole group: **Shop rate** on Machining Time, **Price per
setup** on Setup Charges, and the material's price on Materials.

::: tip
A machining time you type replaces Toolpath's time for that operation ("Entered by hand: replaces
the plan's times"). A new plan won't change it until you clear it.
:::

## Leave a line out {#leave-out}

Untick a line, or a whole group, to leave it out of the price. It stays in the table, so you can
tick it back.

## Add a line {#add-a-line}

- The **+** on a group (**Add item**) adds a line to it: a material, a setup charge, any cost.
- A line's **⋯** has **Duplicate**, **Add child**, **Convert to…**, **Move up**, **Move down** and
  **Delete**.
- Drag a line by its handle to reorder it. Drag it right, under another line, to nest it there.

Lines you add stay when Toolpath plans the part again.

## Time from rules {#time-from-rules}

A small blue time beside an operation means your shop's [rules](settings/rules.md#time-adjustment)
changed its machining time, and the change is already in the price. Point at it to see which rules
and by how much (**Time adjusted by rules**). Typing over the operation's time replaces it, and the
mark is struck through.

## View program {#program}

**View program** shows the operations in order, with their tools and times, and what Toolpath
didn't machine.

**Play simulation** on the viewer's toolbar plays the toolpaths, one operation at a time: set the
speed, jump with **Previous operation** and **Next operation**, or turn on **Autoplay next
operation**. **Material Removal** shows the stock being cut. It is an approximate preview, not a
check for collisions or gouges.

![View program: the operations list, the tool cutting the part, the operation details and the playback bar under the part](./images/program.png)

## Estimate without times {#without-times}

Price the part now, without waiting for Toolpath's machining times, or when Toolpath couldn't
plan it.

- On a part that has never been priced, choose **Estimate without times** in its status menu on the
  quote. It starts blank: enter the machining time and setup costs by hand.
- On a part with an earlier estimate, click **Estimate without times** on this page, then **Use
  previous estimate** or **Start blank**.

Either way, times that arrive later won't change this estimate. Materials, other costs and the
lines you added are kept.

## When the estimate is of an earlier plan {#stale}

If the plan changed after this estimate was made, the figures are greyed out and the part's status
has a dot: "Plan changed since the estimate was generated". **Export CSV** and **Confirm
estimate** wait ("The estimate is of an earlier plan"):

- While Toolpath works (**Updating…** or **Calculating times…**), wait. The page updates by
  itself, and the last price stands until then.
- If the status reads **Update failed**, choose **Try again** in the part's status menu (can be billed),
  or use [Estimate without times](#without-times).

## Confirm estimate {#confirm}

**Confirm estimate** approves the estimate and moves the part to Quote. **Back to Review Plan**
takes it back. **Export CSV** downloads this estimate as a spreadsheet.

A part already in Quote moves back from the quote's timeline, not from here.

## An assembly's estimate {#assembly}

A file with several parts has an Estimate page of its own, where you say how many of each part one
assembly has.

![An assembly's Estimate page: Quantity, each part with its Count per assembly, Pieces, Each and Total, and Price each assembly](./images/assembly-estimate.png)

- **Quantity**: how many assemblies you price.
- **Count per assembly**: how many of each part one assembly has. "File says ×4" shows what the
  file has. **Pieces** is the assemblies quoted × the count.
- A part counted **0** is not made: not priced, not on the quote, and not sent to Toolpath. The last
  part made can't be counted 0; to leave the whole assembly out, use
  [No quote](quote.md#no-quote).
- **Each** is what one piece of the part costs before its one-time charges, such as setups.
  **Total** is all its pieces plus those charges, so it is more than **Each** × **Pieces**.
- **Price each assembly** and **Total** add up its parts. Click a part's name to open its own
  estimate.

Counts can change in Estimate and Quote. On a sent quote, counting a part back from 0 asks first:
the quote is no longer sent.

## If something looks wrong {#trouble}

- The price looks too low: [The price looks too low](troubleshooting.md#price-low).
- **Calculation failed**, **Analysis failed** or **Update failed**:
  [Calculation failed, Analysis failed or Update failed](troubleshooting.md#part-failed).
- The part stays on Planning: [A part stays on Analyzing or Planning](troubleshooting.md#part-stuck).
