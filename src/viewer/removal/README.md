# Material-removal preview

**Material Removal** on the estimate viewer's playback bar is an approximate,
cutter-driven visualization, not CAM verification. It is off by default and resets when playback
closes. Ordinary completed-cut stock rendering remains unchanged.
Closing through non-action selection or changing part/calculation also resets the opt-in before
checkpoint fetching; manual action changes and autoplay within the open session retain it.

## Appearance and playback

- Removal is **Solid-only**: opaque neutral-gray surviving stock, with the active action's remaining
  removable material in the viewer's feature-highlight palette. Multi-feature actions highlight
  their full removal region; there is no guessed section-to-feature ownership.
- Solid hides finished CAD only while removal stock is available and visible. Hiding stock,
  disabling removal, closing playback or falling back restores CAD. There is no CAD-reference control.
- Each surface uses one opaque pass. Existing IPG outlines remain depth-tested throughout playback;
  uncut material occludes them. Toolpath colors, line widths and legend are unchanged.
- Opening playback or manually selecting/stepping to an action lands paused at **0:00**.
  Autoplay still advances between actions. Speeds are **1×, 2×, 5×, 10× and 25×**.
- Exact surviving stock and cutter-driven temporary stock remain separate throughout the action.
  Genuine or approximate residuals stay highlighted at completion—no fades, endpoint substitution
  or forced deletion. Sampling pitch and residual volume remain available in worker/fixture diagnostics,
  not as a persistent playback label.
- Removal's state shows on its playback-bar button (`RemovalStatus`), never as a sentence: busy
  (spinner, `aria-busy`) while preparing or seeking; greyed with the reason where the operation
  cannot be previewed (absent stock models, no toolpath, unsupported tool or axis); a danger alert
  beside the bar when it fails. The worker's error text stays out of the page. Ready playback has no
  status. Stock visibility is controlled from the ordinary viewer toolbar, not the playback bar.

## Geometry and approximation

There is one implementation: `AdaptiveAnchoredSession` selects a resource-bounded pitch for
`AnchoredSession`, which renders the exact after-IPG underneath a sampled before-minus-after shell.
Only this temporary shell is removed by actual cutting/lead sweeps.

`dexels.ts` projects stock into the calculated fixed tool axis and retains multiple material intervals
per ray. Double-precision signed crossings and half-open triangle ownership avoid automatic stock
repair. Validation first checks original indexed edge pairing, preserving distinct closed edges
that happen to share coordinates. Exact-position pairing remains the fallback for split-vertex
export seams. Both require opposite edge winding; degenerate edges and unclosed sampled crossings
still fail, without changing checkpoint buffers. `spatial.ts` indexes checkpoint faces and cutting
moves in 32×32 tiles. Both coarse checkpoint differences and every nonrapid cutter footprint seed
tiles; fine sampling does not rely only on a coarse delta hit. `surface.ts` emits exposed columns
without smoothing or moving sampled boundaries.

The starting pitch is 0.05 mm for cutters ≤4.8 mm diameter, otherwise 0.1 mm. Resource failures alone
can retry at progressively coarser pitches through 1 mm, rebuilding from exact sources and replaying
all cuts. Invalid geometry, tools or provenance fail explicitly rather than trigger a quality retry.
Optional preparation is evicted before reducing foreground quality.

Production playback uses the approved **0.02 mm radial/depth sweep tolerance**
(`REMOVAL_SWEEP_TOLERANCE`). Temporary material within that margin of an actual sweep counts as cut.
This is an explicit cutting approximation, not a surface-error certificate. It does not change
the exact after-IPG, act during rapids, remove stock outside the cutter margin, or clear material
at completion. Cold, prepared and retried sessions use the same policy. Direct `AnchoredSession`
tests can explicitly use zero tolerance.

Only cutting tips/flutes remove material—not holders, shanks, necks or presumed stickout. Ball/radius
tools use analytic tip profiles and continuous convex minimization. Other supported tools use radial
profiles and bounded sweep sampling. Unsupported tools or changing-axis machining fall back safely.
Cutting profiles use supported cutting-only outlines, never `toolSolid`'s display placeholders.
Pointed cutters require a finite positive tip angle (at most 180°); radius endmills require a finite
corner radius within the tool radius. Invalid or out-of-flute profile points fail explicitly instead
of being filtered or substituted with a cylindrical envelope. Display-only tool placeholders are unchanged.

Column footprints can exaggerate tiny or thin remnants, and checkpoint meshes may disagree with the
cutter model. These are accepted preview limitations, not grounds for deleting residuals. Sampled
volume and maximum span are diagnostics, not certified geometric accuracy. Small after-only checkpoint
differences are reported separately; the authoritative after-IPG is always preserved.

## Responsiveness and resource ownership

- `limits.ts` is the shared source of existing input, overlap, tile and scratch limits.
  Budget errors distinguish shared-room pressure from capacity failures explicitly, not by message.
- `renderer.ts` owns each action's meshes, materials and disposal. `stock.tsx` owns worker/clock
  coordination and retained-stock handoff. `tool-playback.tsx` remains behind the viewer's lazy
  boundary and advances the clock only after the existing readiness/attachment gates.
- Playback timeline/section metadata and path colors are built outside React render, sharing 0.5 ms
  cooperative foreground task slices. Obsolete builds abort on action/time changes or closing.
  Only the selected path's buffers are retained; unrelated renders reuse them. Tool/path visibility
  and the clock wait for those buffers, without counting loading time as motion. Played paths skip
  frustum-bound scans on attachment; GPU uploads/rendering still require browser/hardware validation.
- The worker receives packed actions and returns dirty tiles only; it constructs timelines from the action's total
  machining time. No dormant section-feed timing or whole-stock replay mode is supported.
- `worker.ts` runs cooperative replay and sends stable-ID dirty tiles. `tiled-geometry.ts` packs them
  into one GPU geometry per surface pass with stable slots, packed live indices and bounded dirty
  upload ranges. Byte-identical connectivity and normal data skip uploads; changed winding is preserved.
- `client.ts` admits one in-flight request, coalesces targets, rejects stale replies and has a
  30-second watchdog. The viewer requests up to 30 Hz; the standalone client defaults to 20 Hz.
- Geometry attaches at the start of a render frame and is acknowledged only after attachment.
  Paused seeks supersede pending attachments synchronously. Obsolete replay is interrupted at yield
  points; deterministic checkpoints avoid replaying every seek from the beginning.
- Startup, restart, resume-after-seek and action completion wait for matching attached geometry.
  Loading time never becomes catch-up motion. The preceding simulated stock remains visible through
  same-run handoff; completed-cut stock is used only for framing and explicit failure fallback.
  Its hidden geometry still supplies framing, but its ordinary outlines are built only when a
  failure displays that fallback. Removal's own exact, depth-tested outlines remain visible.
- The seeking busy mark appears after 250 ms, stays visible at least 300 ms and clears after 150 ms
  of settled acknowledgment. Only feedback is delayed, never simulation or attachment.
- `pool.ts` uses at most two physical workers: active simulation and paced preparation. Up to two
  exact upcoming actions can be prepared in unused shared room, nearest first. Matching preparation
  promotes its physical worker without cloning sessions. Foreground paused seeks suspend speculative
  CPU work without discarding cached sessions. Insufficient room means normal cold initialization.
  A standby worker crash evicts only its optional sessions and releases its reservation; foreground
  playback continues. Active/promoted-worker errors still produce the completed-cut failure fallback.
- Packed input copies, decode, validation, projections and sampling use cooperative slices.
  Selected-action packing/copies use task yields with a shared 0.5 ms CPU slice rather than waiting
  for browser idle time. Optional preparation copies remain idle-scheduled.
  Exact decoded checkpoints can be shared across adjacent actions after complete byte matching.
  Prepared endpoint buffers remain independently transferable.
- Outline edge sorting uses stable integer-word passes with eight bytes per key, reusing completed
  coordinate-welding and vertex-order scratch. When that scratch fits all digit histograms, a single
  sequential walk counts them before redistribution; there are no whole-buffer conversion passes.
  This preserves the original first face at tied edges, quantization, 15° threshold and outline bytes
  without another edge-sized allocation. Insufficient scratch retains the bounded comparison sort.
  Both paths preserve cancellation. Topology pairing uses exact wide-integer parity without floating
  remainder or truncation; all indexed-first validation and exact-position fallback checks remain.
- Face spatial indices retain two-pass, byte-bounded CSR allocation and original source ordering.
  Direct face loops eliminate per-triangle generators, callback/bounds-array creation and traversal
  outside integer candidate bounds. Clipping occurs after the unchanged tile-boundary rounding;
  memberships, candidate coverage, index limits and cooperative cancellation remain unchanged.
  No additional per-face cache is retained across retries.
- Action/run identities isolate responses and caches. Closing, disabling, run changes and failures
  terminate pooled workers and release resources. Manual action changes during active work cancel
  that worker rather than overlap old computation with a new input allocation.
  Accepted run identity must be present on the baseline; the part's current job and `ready` pipeline
  are not evidence of provenance, including on historical revisions.

Hard limits are **40 MiB combined checkpoint inputs**, **40 MiB decoded stock per checkpoint**,
**1,250,000 triangles per decoded stock**, **16 MiB typed timeline**, **64 MiB path
construction**, **320 MiB per simulation**, **512 MiB shared overlap**, **100,000 surface quads**, **2,048 candidate tiles**,
**8 MiB spatial indices**, **8 MiB crossing scratch**, and **512 KiB concurrent standby scratch**.
The raw GLB cache has four entries/64 MiB. The overlap gate is not a total runtime RSS or GPU cap.
The additional shared room serves active/prepared coexistence only: individual preparation,
surface allocation and resource-selected pitches retain the existing 320 MiB simulation gate.
No material spans or required tiles are silently dropped to satisfy a limit.
Input/triangle/overlap allowances support larger exact checkpoints such as Mallet without changing
the simulation or cutter tolerance. Size-limit errors are distinct from unsupported GLB/accessor
formats. Preparation still uses only spare shared room, with acknowledged reservations and eviction.

Artifact provenance comes from the accepted run's authenticated manifest. Each action requires its
after-IPG and the nearest preceding published stock across setups (or initial stock). Entries with
neither a published toolpath nor stock carry the preceding published state; rounded `0s` or missing
times alone never authorize fallback. This is graceful preview degradation, not proof the omitted
operations made no physical cut. Their possible residual material is not erased at completion.
A published path without stock still blocks removal. Failed downloads or invalid published meshes
are never replaced with older checkpoints. Manual playback and lookahead use the same selection.
Edited/stale stock, unsupported input, memory refusal and worker failure retain ordinary completed-cut fallback.

## Local validation

Run focused tests with `pnpm exec vitest run src/viewer/removal`, then `pnpm check` and
`pnpm format:check`. Tests cover tool profiles, layered stock, rapid/lead semantics, protected stock,
the approved margin, adaptive retries, deterministic replay, cancellation, preparation/promotion,
attachment races, appearance, disposal and resource limits.
`src/viewer/playback-lifecycle.test.tsx` additionally mounts production hooks with real React effects
in jsdom to exercise session closing/reopening, part/run changes and autoplay. It does not render WebGL.
`src/estimate/part-viewer.test.tsx` checks the mounted viewer wrapper's lazy canvas wiring, bridge
teardown and focus handoff. Pool tests additionally drive a real client through standby failure,
foreground seeking and preparation-queue recovery with fake physical workers.

Existing local fixtures are preserved. Replay equivalence is not accuracy approval, and software-renderer
browser checks do not establish hardware frame rate. Human viewer verification remains required
before committing or pushing changes.
