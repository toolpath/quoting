# Materials

The materials you quote in, what you pay for them and how Toolpath cuts them. A new account has
Steel, Stainless steel and Aluminium, at standard prices.

## Add a material {#add}

1. Open **Settings** → **Materials**.
2. Press **New material**. A new row appears.
3. Click a cell to change it: **Name**, **Family**, **Price**, **Density**.
4. To type the price per kilogram instead of per pound, open the row's **⋮** menu and choose **Use
   metric** (or **Use imperial** to go back).

A part's material is chosen in [Plan Part](../plan-part.md#part-inputs), at upload, or by its
[process](processes.md).

## What each field changes {#fields}

| Field   | Unit, new material                 | What it changes                                                  |
| ------- | ---------------------------------- | ---------------------------------------------------------------- |
| Name    | text                               | The name you pick the material by.                               |
| Family  | Aluminium & non-ferrous (N)        | How Toolpath plans and times the cutting. See [Family](#family). |
| Price   | per lb or per kg, in your currency | The material charge. See [Price](#price).                        |
| Density | lb/in³ or kg/m³                    | The weight of the stock, and so the material charge.             |

## Price {#price}

Each part's estimate has a row under **Materials**, named after the material: the stock's weight
times this price. The weight is the volume of the stock block the part is cut from, times the
**Density**, for every piece. The part's [stock](stock.md) decides how big that block is. With no
price or no density there is no row.

Picking a family fills in its standard price and density where yours are empty or 0:

| Family                      | Price per kg | Density    |
| --------------------------- | ------------ | ---------- |
| Steel (P)                   | 1.20         | 7850 kg/m³ |
| Stainless steel (M)         | 4.50         | 8000 kg/m³ |
| Aluminium & non-ferrous (N) | 6.00         | 2700 kg/m³ |

Change them to what you pay. Prices are worked out from the material as it is now, so a new price
changes every part in this material.

## Family {#family}

The family tells Toolpath what it is cutting, which sets the feeds and speeds of every tool, and so
the machining time. Toolpath plans three families: Steel (P), Stainless steel (M) and Aluminium &
non-ferrous (N). A part with no material is planned as aluminium.

The family also decides which [built-in tool libraries](tool-libraries.md#built-in) suit the
material: a library meant for other families says **Meant for** beside it.
