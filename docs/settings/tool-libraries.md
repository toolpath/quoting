# Tool Libraries

The tools Toolpath may plan a part with. Which tools it can use decides how a part is cut, how long
it takes and so its price, and what is left unmachined.

There are two kinds, both on **Settings** → **Tool Libraries**:

- **Fusion** libraries: your own tools, exported from Autodesk Fusion and uploaded.
- **Implicit** (built-in) libraries: ranges of standard tools that Toolpath makes to suit each
  part. A new account has one, **Default tools**.

A part picks libraries in its [tool crib](#cribs).

## Upload a Fusion tool library {#upload}

Export it from Fusion:

1. In Autodesk Fusion, open the **Manufacture** workspace and click **Manage** → **Tool Library**.
2. In the left panel, right-click the library and choose **Export library**.
3. In **Save as type**, choose **Fusion Tool Library (\*.json)**. Fusion's default, the zipped
   `.tools` file, is not accepted.
4. Click **Save**.

Then upload it:

1. Open **Settings** → **Tool Libraries** and press **Upload Fusion library**.
2. Under **Fusion tool library (.json)**, press **Choose a Fusion library** and pick the file.
3. Give it a **Name** (the file's name unless you type one) and press **Upload**.

The file can be up to 100 MB, and the library up to 67.1 MB once read. If it is refused, see
[A tool library upload is refused](../troubleshooting.md#library-upload).

The library's row shows its version, size, upload date and tool count. Its **⋮** menu has:

- **Rename**.
- **Upload new version**: pick the new export. Parts keep the version they have until it is updated
  in their tool crib (**Update to v2**).
- **Delete**: parts already using it keep it until their tool crib is next changed; no other part
  can add it.

## Built-in libraries {#built-in}

An implicit library describes tools instead of listing them: which tool types, in which sizes.
Toolpath makes the tools a part needs from it. **Default tools** has every type in inch sizes, with
drills in inch and metric too, and corner rounders off. It is the fallback library (see
[Library order](#library-order)) and can't be deleted.

To add one, press **New implicit tool library**; to change one, click its name. In the dialog:

- **Use with**: the material families it is meant for, or **All materials**. A part in another
  family still can use it; its tool crib says **Meant for** beside it.
- **Tool lists**: **Same for all** materials, or **Per material**, each family its own sizes.
- **Available tools**: a row per tool type with a switch, its units (Inch, Metric, or Inch and
  metric) and its sizes. See [Tool sizes](#sizes).

Tool types: Face mill, Flat endmills, Bull nose endmills, Ball mills, Drills, Chamfer tools,
Keyseat cutters, Taps and Corner rounders.

## Tool cribs {#cribs}

A tool crib is the list of libraries a part is planned with. Each setup of a part has one, chosen
on the setup's card in [Plan Part](../plan-part.md#setups-and-frames); a part starts with its
upload's or its [process](processes.md)'s crib.

- **Add a tool library** adds one; the **×** removes one. A crib holds up to 16 libraries.
- An empty crib can't be planned: "No tool library. Add at least one to plan this part with."
- "No library here supplies …" names tool types none of the crib's libraries has. Those come from
  the first library's own defaults.
- **Meant for …** beside a library: it is meant for another material family.

Where no tool of the crib fits a cut, Toolpath may still plan and time it with a tool of its own,
which a rule of **Standard checks** flags in red; or it leaves the feature unmachined as "No tool
in your libraries fits". See [No tool fits](../troubleshooting.md#no-tool).

## Library order {#library-order}

The crib's libraries are in priority order: each operation uses the first library with a tool for
it. Uploaded (Fusion) libraries always come before implicit ones, and each moves up or down only
among its own kind, with the arrows beside it.

With a Fusion library in the crib, the fallback library (**Default tools**) is tried last, for
tools your libraries lack. The crib says so: "Default tools, the fallback library, is tried last,
for tools these libraries lack."

## Tool sizes {#sizes}

Open an implicit library's details (the arrow at the start of its row) to see, for each tool type,
its sizes in inch and in metric. In the editor, each type's sizes are set by fields such as **Min
diameter**, **Max diameter**, **Max L/D**, **Flutes** and **Diameter increment**. A blank field shows
its default in grey. A field marked "Saved; planning doesn't use it yet" is kept but does not change
plans yet.
