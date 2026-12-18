# Processes

A process is a starting set for a part: its material, machine, tool crib, stock and rules. Pick one
when you upload a part and the part starts with all of them; you can still change each one on the
part. A new account has one process, **Default**, marked **Default**.

## Make a process {#make}

1. Open **Settings** → **Processes**.
2. Press **New process**, or click a process to edit it.
3. Fill in the fields below and press **Save**.
4. To have new uploads start with it, tick **Use as the default process for new uploads**, or
   choose **Set as default** from its **⋮** menu.

The [Machines](machines.md), [Tool Libraries](tool-libraries.md), [Stock](stock.md) and
[Rules](rules.md) pages listed under **Processes** hold what a process picks from.

## What each field changes {#fields}

| Field                                      | What it gives a part                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| Name                                       | The name you pick the process by, for example "3-axis aluminum".                        |
| Material                                   | Its [material](materials.md).                                                           |
| Machine                                    | The [machine](machines.md) its setups run on.                                           |
| Tool Crib                                  | The [tool libraries](tool-libraries.md#cribs) it is planned with, in order.             |
| Stock                                      | The [stock setting](stock.md) its blank is sized by.                                    |
| Rules                                      | The [rule sets](rules.md#rule-sets) it is checked against. None ticked means every set. |
| Use as the default process for new uploads | New uploads start with this process. Only one process is the default.                   |

Leave a field as **None** (or the crib empty) and the part keeps the value it would have had
without the process.

## How a process applies to parts {#parts}

- A process is copied onto a part when the part is uploaded with it. Editing or deleting the
  process later does not change parts already made.
- In [Plan Part](../plan-part.md#part-inputs), choosing a process replaces the part's material,
  stock and rules. A stock cut from a body, or a fixed stock, stays.
- With no default process, new uploads start with none: the page says "No default process: new
  uploads start with no process."

## Delete a process {#delete}

Open its **⋮** menu and choose **Delete**. Parts started with it keep their settings.

Deleting a material, machine, stock setting, tool library or rule set that a process uses asks
first, and deletes those processes with it
([A setting cannot be deleted](../troubleshooting.md#delete-refused)).
