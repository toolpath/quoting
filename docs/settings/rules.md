# Rules

Checks that flag features, tools and operations worth a second look, such as deep holes or sharp
inside corners, and can add time for them. Flags show on [Review Plan](../review-plan.md#rules); a
rule that adds time changes the price.

## Rule sets {#rule-sets}

Rules are kept in sets. A new account has one set, **Standard checks**: deep milled features
(length over diameter 8 or more, yellow), deep holes (12 or more, yellow), sharp inside corners
(red), and tools Toolpath had to add outside the part's tool crib (red).

A part is checked against the sets chosen for it (**Rules** in
[Plan Part](../plan-part.md#part-inputs), or its [process](processes.md)), or every set when none
is chosen. A set chosen for a part and then deleted no longer applies.

To make or change a set:

1. Open **Settings** → **Rules**.
2. Press **New rule set**, or click a set to change it.
3. Give it a **Name**.
4. Add rules: press a **Quick add** chip (Deep holes, Deep pockets, Tight corners, Small holes, Fine
   threads, Sharp corners, Slow features, Small tools, Long reach, Long passes), or start one under
   **Features**, **Tools** or **Operations**.
5. Set each rule's limit and colour, and its options below.
6. Press **Save**.

Each rule has:

| Option         | What it does                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------- |
| On/off switch  | **Turn rule off** keeps the rule but stops it flagging or changing time.                      |
| Materials      | The [materials](materials.md) it applies to. None chosen: every material.                     |
| Time           | **Time: no change**, **Time: + add** (minutes) or **Time: × multiply** (a factor). See below. |
| Duplicate rule | Copies it, to make a similar one.                                                             |

A set holds up to 200 rules.

## Time adjustment {#time-adjustment}

A rule with a time adjustment changes the machining time of every operation it flags: the operation
itself, its tool, or a feature it cuts.

- **Time: + add**: adds minutes to the operation (a negative number takes them off), at most a day
  either way.
- **Time: × multiply**: multiplies the operation's time by a factor above 0, up to 20.

Each rule counts once per operation, however many of its features break it. Minutes add up and
factors multiply: two rules at ×1.2 make ×1.44. The new time is priced like any machining time, and
the Estimate page marks it [Time adjusted by rules](../estimate.md#time-from-rules). A feature that
nothing machines has no time to adjust.
