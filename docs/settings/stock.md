# Stock

Rules for sizing the blank a part is cut from. A stock setting is not a size: it says how much
extra material to leave around each part, how much the vise grips, and what bar sizes to round up
to. Toolpath sizes each part's blank from it. A new account has one, **Flat Bar**, in inches.

A fixed size for one part, or a blank cut from another body of its file, is set on the part in
[Plan Part](../plan-part.md#stock), not here.

## Make a stock setting {#make}

1. Open **Settings** → **Stock**.
2. Press **New stock setting**, or click one to change it.
3. Give it a **Name**, choose its **Type** (**Flat Bar** or **Round Stock**) and whether it is
   **Entered in** **Imperial** or **Metric**.
4. Fill in the **Oversize** and **Rounding** of each row. The model beside the fields shows what
   each one measures; **Drawings** shows them on flat drawings.
5. Press **Save**.

Changing **Type** starts that type's rows from their defaults.

## Oversize, grip and rounding {#oversize}

| Type        | Row           | Oversize                                    | Rounding                       |
| ----------- | ------------- | ------------------------------------------- | ------------------------------ |
| Flat Bar    | Width (X)     | Least extra material on each side           | Round the width up to this     |
| Flat Bar    | Depth (Y)     | Least extra material on each side           | Round the depth up to this     |
| Flat Bar    | Thickness (Z) | Least extra material on top                 | Round the thickness up to this |
| Flat Bar    | Grip          | Material below the part that the vise holds | none                           |
| Round Stock | Diameter      | Least extra material around the part        | Round the diameter up to this  |
| Round Stock | Length        | Least extra material at the front           | Round the length up to this    |
| Round Stock | Grip          | Material the vise holds                     | none                           |

A rounding of 0 leaves that size unrounded. A new setting starts at 0.03 in oversize and 0.25 in
rounding and grip (Imperial), or 0.5 mm and 5 mm (Metric).

## What a stock setting changes {#effect}

- The size of each part's blank, which Toolpath plans from.
- The weight of that blank, and so the part's [material charge](materials.md#price).

A part keeps its own copy of the setting it was given, so editing a setting leaves existing parts
alone. To bring a part up to date, open it in [Plan Part](../plan-part.md#stock) and press **Use
current profile settings**.

## Delete a stock setting {#delete}

Open its **⋮** menu and choose **Delete**. Parts keep their saved stock and estimates; the setting
can't be chosen for new parts. The last stock setting can't be deleted: add another first.
