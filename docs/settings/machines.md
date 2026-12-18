# Machines

Your machines: how fast the spindle turns, how long a tool change takes, and whether it runs 3 axis,
3+2 or both. Each setup of a part's plan runs on one machine, chosen on the setup's card in
[Plan Part](../plan-part.md#setups-and-frames). A new account has **Default machine**.

## Add a machine {#add}

1. Open **Settings** → **Machines**.
2. Press **Add machine**, or click a machine to change it.
3. Fill in the fields below and press **Save**.

## What each field changes {#fields}

| Field             | Unit, new machine             | What it changes                                                     |
| ----------------- | ----------------------------- | ------------------------------------------------------------------- |
| Name              | text, for example "Haas VF-2" | The name you pick the machine by.                                   |
| Max spindle speed | RPM; 10000                    | The fastest spindle speed Toolpath plans with. See [below](#times). |
| Tool change time  | seconds; 0                    | Time added for every tool change. See [below](#times).              |
| Processes         | 3 axis, 3+2; both on          | What a setup on this machine can be. See [below](#axes-and-tilt).   |
| Max tilt          | degrees; 90 (3+2 only)        | How far a 3+2 setup can turn the part. See [below](#axes-and-tilt). |

## 3 axis, 3+2 and tilt {#axes-and-tilt}

**Processes** says which kinds of setup the machine runs. At least one stays on. A setup's
**Process Type** in Plan Part offers only what its machine runs.

- **3 axis**: the part is cut from one direction per setup.
- **3+2**: the machine tilts the part, so one setup can cut from several directions.

**Max tilt** shows when 3+2 is on: above 0° and at most 180°. A 3+2 setup can only cut directions
within this tilt; Plan Part refuses a feature beyond it, saying the setup can't reach that
direction. Toolpath also analyzes the part's tilted directions with this limit.

## Spindle speed and tool change time {#times}

- **Max spindle speed** is sent to Toolpath with the plan. Toolpath keeps every tool's spindle
  speed under it when it plans.
- **Tool change time** is added to every operation that uses a different tool from the one before.
  Toolpath's machining times leave tool changes out, so set this to quote them. It is priced at the
  [machining rate](estimates.md#machining-rate) like any other machining time.
