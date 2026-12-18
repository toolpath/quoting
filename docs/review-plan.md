# Review Plan

Check the plan Toolpath made before you price it. Nothing can be changed here: to change the plan,
click **Edit Plan** and go back to [Plan Part](plan-part.md).

![Review Plan: six setups in the tree, each in its own colour on the part, the coverage bar with machined and not machined counts, and the Rules list on the right](./images/workflow-review.png)

The switch over the part colours it four ways: **Selected** (only what is open or selected),
**Directions** (each setup and frame in its colour), **Rules** (what breaks a rule) and **Not
Machined** (what the plan leaves).

## Toolpath's setups {#setups}

The tree lists each setup Toolpath planned, with the direction it is cut from. Open one to see the
features it machines and the tools it uses; the part turns to the way that setup holds it. Pick a
feature in the tree or on the part to see its details under **Feature**: where it's cut from, the
rules it breaks and its sizes.

## Added setups {#added-setups}

A setup marked **added** is one Toolpath added after yours, for features none of your setups
faces. Toolpath adds setups only when **Toolpath may add setups** is on in Plan Part, or when you
stated no setups. Each added setup is another setup charge in the estimate.

## Not machined {#not-machined}

Click the coverage bar to open the **Not machined** list: what the plan leaves uncut, grouped by
reason. Each group, or each line you open, says what to change: in the plan, the tool library or
the CAD model. The reasons:

| Reason                                       | What it means                                           |
| -------------------------------------------- | ------------------------------------------------------- |
| **No tool in your libraries fits**           | No tool in the setup's tool crib can cut it.            |
| **Inside corner too tight**                  | The inside corner is tighter than any cutter can reach. |
| **No room for any cutter**                   | There's no space for a tool to get in.                  |
| **Left out of the plan**                     | Toolpath left it out of every setup.                    |
| **Planned, but no pass cuts it**             | It's in a setup, but no toolpath reaches it.            |
| **Cut with a pocket from another direction** | Another setup's pocket removes it.                      |
| **Could not be measured**                    | Toolpath couldn't read its size.                        |
| **Not part of any feature**                  | Faces no feature includes.                              |
| **Roughed, not finished**                    | Toolpath roughs it, but no pass finishes it.            |

Point at a line for **Zoom to** and **Isolate**.

::: tip
What isn't machined isn't priced. A part with features in this list can look cheap. Fix the plan,
or price the work by hand on the Estimate page.
:::

## Rules {#rules}

**Rules** on the right lists the features, tools and operations that break your shop's rules,
grouped by rule. Pick one to find it on the part. **Rules** in the switch over the part colours
them.

A rule can also change machining time. That shows on the Estimate page as
[Time from rules](estimate.md#time-from-rules). Set up your rules in [Rules](settings/rules.md).

## Explode {#explode}

![The exploded view: each machined feature pulled out from the part along the direction that cuts it, with the Plan and Rules switch and the slider below](./images/workflow-explode.png)

**Explode** on the viewer's toolbar pulls each machined feature out along the direction that cuts
it, so you can see what each setup does. The slider sets how far. **Plan** moves every machined
feature; **Rules** moves only what breaks a rule. **Collapse** puts the part back. It shows the plan
you have; it sends nothing to Toolpath.

## Approve or edit the plan {#approve}

- **Approve Plan** moves the part to Estimate. If something needs a look first, the app asks
  [Ready to move on?](#ready-to-move-on).
- **Edit Plan** takes the part back to Plan Part, to change it.

Neither sends anything to Toolpath.

## Ready to move on? {#ready-to-move-on}

When you move a part on from Review Plan, with **Approve Plan** or from the timeline, the app
checks the plan first. If anything needs a look, **Ready to move on?** lists it, for example
features nothing machines, features roughed but not finished, or setups with nothing in them.

- **Show** takes you to the item.
- A red item stops the move: fix it first.
- With only warnings, **Move on anyway** goes ahead.

## If something looks wrong {#trouble}

- The price looks too low: [The price looks too low](troubleshooting.md#price-low).
- No tool fits: [No tool fits](troubleshooting.md#no-tool).
- Toolpath refused the plan: [Toolpath could not plan the part this way](troubleshooting.md#plan-refused).
