# Plan Part

Tell Toolpath how you want the part made: how it is held, which features are cut from where, and
what it is cut from. Nothing here is required: a part Toolpath has planned its own way can go
straight on with **Review**.

![Plan Part: the tree with Toolpath Decides, Ignore and two setups, Setup 1 open with its Machine, Tool Crib, Workholding and Process Type, and Undo, Redo, Discard and Apply](./images/plan-light.png)

On the left is the tree: the part, its setups and frames, and the **Toolpath Decides** and
**Ignore** rows. On the right are the details of whatever is open: the part, a setup, a frame or a
feature.

## Setups and frames {#setups-and-frames}

A **setup** is one way the part is held, on one machine. It is **3 axis** or **3+2**. A 3+2 setup
holds the part once and cuts it from several tilted directions; each direction is a **frame**
under the setup.

- **Add setup** at the foot of the tree adds one. Then [pick its Z axis](#z-axis) on the part.
- **Add frame** adds a frame to the open 3+2 setup, picked the same way.
- With no setups yet, **Auto setups** adds a setup for each of Toolpath's own, and **Auto plan**
  does that and pins each feature where Toolpath planned it.
- **Toolpath may add setups**, at the foot of the tree, lets Toolpath add setups after yours for
  features none of yours can reach. Off, Toolpath plans only in your setups.
- Drag setups and frames in the tree to change their order.

Setups you add are instructions to Toolpath, not a finished plan: Toolpath plans the toolpaths
within them when you **Apply**.

## Pick the Z axis {#z-axis}

When you add a setup or frame, click a flat face on the part to use its normal, or a hole to use
its axis. The setup is held with that side facing up.

- **Add setup** opens the new setup's card. Change its settings first if you like. Click a flat face
  along a direction Toolpath has analyzed, which no other setup faces, and the setup is added at
  once. Any other pick, such as a hole or a direction not analyzed yet, waits: **Flip** turns it the
  other way, then click **Add setup**, or click in **Selection Mode** (**Frames** on a 3+2 setup).
  Where the card says another setup already faces this way, open that setup or pick another face.
  Once added, the setup's card stays open to work on.
- **Add frame** always waits: **Flip** it if needed, then click **Add frame**.

To change it later, open the setup: **Machine Z axis** shows **Part side facing up**, with **Flip**
and **Pick on part**. Click **Pick on part**, or anywhere in the section, then a face or hole on the
part; the section is outlined while it takes your clicks. Click **Set orientation** to keep the new
axis, or **Discard** to drop it. The setup stays open either way. In a frame with no features,
**Tool orientation** works the same way, and its button is **Set direction**.

## Selection Mode {#selection-mode}

With a setup or frame open, **Selection Mode** decides what a click on the part does:

- **Adopt**: click one of Toolpath's features to pin it here, or click a pinned one to unpin it.
  The list shows what will be added and taken out. Click **Confirm**.
- **Create/Edit**: make a feature of your own from the regions you pick, or edit one. See
  [Pick regions](#pick-regions).

A **Pinned** feature is cut from that setup or frame. Toolpath plans everything not pinned or
ignored itself.

## Pick regions {#pick-regions}

In **Create/Edit**:

1. Click a region on the part. Each click adds that region and the ones between it and your
   earlier picks. **Alt**-click adds that region alone. **Shift**-click adds its whole feature.
   Hold Shift or Alt to see what a click would take.
2. The picked regions wait in the box and change nothing yet.
3. Click **Create feature** to make them one feature in the open setup or frame.

Editing a feature works the same way; **Save** keeps it. **Discard** drops what you picked.

## Toolpath Decides and Ignore {#toolpath-decides-and-ignore}

Two rows in the tree hold the regions you haven't pinned:

- **Toolpath Decides**: Toolpath chooses how to cut them.
- **Ignore**: already at their final surface, so they are not cut at all. Use it for faces that
  come finished on the stock.

Click a row, pick regions on the part, then click the button in the box: **Leave 3 to Toolpath** or
**Ignore 3 regions**.

The **Holes** row groups alike holes. To plan some holes of a group apart from the rest, open the
group's feature, click the pencil beside its hole count, pick the holes, and click **Take holes
out**.

::: tip
Ignored regions are never machined, and so never priced. Ignore only what really comes finished.
:::

## On overlap {#on-overlap}

When regions you pin are already in another frame's feature, **On overlap** decides what happens:

- **Take over**: this frame takes the shared regions from the other features.
- **Keep both**: both frames cut them.

## The coverage bar {#coverage}

The bar over the tree shows how the part's surface is split: **Pinned**, **Ignored** and **Toolpath
Decides**, with how many of each. In Review Plan it shows what is machined and **Not machined**.
Click it to open the [Not machined list](review-plan.md#not-machined).

## Material, stock and rules {#part-inputs}

Open the part in the tree to see its details on the right:

- **Process**: picking one replaces the part's material, stock and rules with the process's own. A
  body or fixed stock stays. See [Processes](settings/processes.md).
- Under **Material & stock**: the stock, with **Edit**; **Material**; and **Rules**, the rule sets
  the part is checked against (**All sets** when none is chosen).

Each setup has its own **Machine** and **Tool Crib**, on the setup's card. The machine limits what
the setup can do (3 axis, 3+2, how far it tilts). The tool crib is the list of tool libraries
Toolpath plans with. See [Machines](settings/machines.md) and
[Tool Libraries](settings/tool-libraries.md#cribs).

## Stock {#stock}

Click **Edit** beside the stock and choose a **Stock mode**:

| Stock mode         | What the part is cut from                                                         |
| ------------------ | --------------------------------------------------------------------------------- |
| **Automatic**      | A blank sized around the part by a stock setting. See [Stock](settings/stock.md). |
| **Fixed Box**      | A box of the size you type: **X**, **Y**, **Z**.                                  |
| **Fixed Cylinder** | A bar of the **Diameter** and **Length** you type.                                |
| **From body**      | Another body of the same file. Only for files with several bodies.                |

The stock's size sets the material cost: the blank's volume × the material's density × its price.

A part keeps a copy of its stock setting. Editing the setting later doesn't change parts already
made. **Use current profile settings** takes the setting as it is now.

## Stock position {#stock-position}

For fixed stock, **Stock position** says where the stock sits along the first setup's cutting
direction:

- **Model centered**: the extra length is split evenly above and below the part.
- **Offset from top**: the stock's top is **Offset** above the part's top.
- **Offset from bottom**: the stock's bottom is **Offset** below the part's bottom.

Top is the part's side facing the first setup's direction. Toolpath checks that the part fits
when it plans.

## Workholding {#workholding}

Each setup's **Workholding** is **Vise** (the default), **Vacuum table** or **None**. Toolpath plans
around it.

- For a vise, **Min grip** and **Max grip** say how far up the stock the jaws reach, in mm. With
  none stated, Toolpath uses 3 to 10 mm.
- A vacuum table doesn't tilt, so its setups can't be 3+2.

**Process Type** (**3 axis** or **3+2**) offers only what the setup's machine runs.

## Apply, Undo and Discard {#apply}

Every change on this page is held until you apply it: setups, pins, ignored regions, stock,
material, machine, tool crib and rules.

- **Undo** and **Redo** step through your changes.
- **Discard** drops every change since the last Apply.
- **Apply** saves them all at once, asks Toolpath for a new plan, and moves the part to Review
  Plan. The plan request can be billed to your Toolpath organization.
- With no changes held, the button reads **Review**: it moves the part to Review Plan and sends
  nothing.

Changes not yet applied are kept in this browser, so a reload doesn't lose them. If someone else
changes the part's plan meanwhile, your edits stay on the current plan, and **Apply** is refused
once so you can check them ([Changed elsewhere](troubleshooting.md#apply-refused)). Only edits kept
across a reload for an older version of the plan are dropped. On a quote already sent, Apply asks first:
changing the plan takes the quote back from Sent.

## Keyboard shortcuts {#keyboard}

| Keys                                  | What they do                                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| Cmd+Z / Ctrl+Z                        | Undo                                                                                          |
| Shift+Cmd+Z / Ctrl+Shift+Z, or Ctrl+Y | Redo                                                                                          |
| Delete or Backspace                   | Unpin the selected feature; with none selected, remove the open setup or frame (after asking) |
| Alt+↑ / Alt+↓                         | Move the open setup or frame up or down                                                       |
| Escape                                | Back out one step: close the pick, clear the selection, close what is open                    |
| Click / Alt-click / Shift-click       | Pick regions; one region alone; a whole feature                                               |
| Hold Shift or Alt                     | Show what a Shift-click or Alt-click would take                                               |
| ↑ / ↓ / Home / End                    | Move through lists, such as the Not machined list                                             |

## If something looks wrong {#trouble}

- Apply is refused: [Apply is refused](troubleshooting.md#apply-refused).
- Toolpath refused the plan: [Toolpath could not plan the part this way](troubleshooting.md#plan-refused).
- No tool fits, or the crib is empty: [No tool fits](troubleshooting.md#no-tool).
- The part stays on Planning: [A part stays on Analyzing or Planning](troubleshooting.md#part-stuck).
