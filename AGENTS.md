# Quoting

`@toolpath/quoting-app`, Toolpath's open-source quoting app. Toolpath develops it in a private
repository beside the `@toolpath` packages. Each release is published to the public repository
`toolpath/quoting` as one commit tagged `v<version>`; that repository takes no pull requests.

## Domain model

This app owns customers, quotes, revisions, estimates and shop settings. Toolpath supplies CAD
analysis, machining plans and calculated toolpaths/times. Keep these responsibilities separate.

| Term                         | Meaning here                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace / API key          | A `Workspace` (table `workspaces`; `workspaceId` on every row it owns) holds a shop's quotes and settings. The app serves one shop and has one `Workspace`, opened by any working configured key (`onlyWorkspace`, `server/lib/only-workspace.ts`); it refuses a database that holds more. An organization is Toolpath's word for the account a key belongs to, as key validation names it. |
| Quote / revision             | A quote has numbered revisions. Only the latest revision, if unlocked and without an accepted order, is editable. Writes must identify the revision they intend to change.                                                                                                                                                                                                                  |
| Assembly                     | One uploaded file on a revision: it owns the stage, approval, quantity (in assemblies) and No quote. Its shapes are bodies until marked parts (`/api/assemblies/:id/shapes/:shapeIndex/mark`, `…/unmark`, `…/shapes/mark-all`): a one-shape file marks itself, two bodies one inside the other mark the inner, cut from the outer.                                                          |
| App part / Engine part       | An app part is one marked shape of its assembly's Engine file, and refers to an upstream CAD part. It keeps its own inputs, plan and estimate. Revision copies can share the original Engine resource and cached artifacts.                                                                                                                                                                 |
| Count / pieces               | A part's count per assembly is `countOverride ?? max(0, shapeCount − stockBodiesTaken)`, or 0 while `unmarked`; 0 is a part not made. Pieces are the assembly quantity × count, what the part is priced at.                                                                                                                                                                                 |
| Report / region              | An analysis result and its recognized surface regions. Region indices belong to that analysis/kernel, not a global namespace.                                                                                                                                                                                                                                                               |
| Feature                      | A direction-dependent machining interpretation of regions. Features can share faces. API feature UUIDs, viewer feature tags and region indices are different identifiers.                                                                                                                                                                                                                   |
| Direction / setup / action   | A direction describes tool approach; a setup is one way the part is held, 3 axis or 3+2, its features each cut from a direction its machine tilts to. Actions describe work within a setup, each with its tool's direction. Setups the person states are constraints, not calculated setups; a 3+2 setup stores its frames.                                                                 |
| Plan / job / toolpaths       | A plan is distinct from its asynchronous calculation and its results. A planned setup can be available while machining times are still pending.                                                                                                                                                                                                                                             |
| Material / stock / tool crib | Material is what is cut; stock is the starting blank. The crib selects tool libraries, separate from machine and workholding settings.                                                                                                                                                                                                                                                      |
| Estimate                     | An accepted baseline plus user patches and added lines, resolved by the shared pricing domain. Machining time alone is not the quoted price.                                                                                                                                                                                                                                                |
| DFM / datasheet              | Manufacturability feedback from feature geometry and detailed machining facts. Preserve report identity and versioned geometry/check caches.                                                                                                                                                                                                                                                |

Geometry uses millimetres, areas square millimetres, angles degrees and machining times seconds
where the contract names them so. Convert display units explicitly; vectors, rates and counts
are not lengths.

### State and pricing rules

- An assembly's stages are **Plan Part → Review Plan → Estimate → Quote** (`setup`, `review`,
  `estimate`, `quote`). Stage, approval, quantity and No quote are the assembly's
  (`server/lib/assemblies.ts`, `/api/assemblies/*`), never a part's; its parts move together.
  `moveForAssembly` in `@toolpath/quoting` governs moves over its parts made (`moveFor` for each
  part), and `assemblyStateOf` names its worst part. Stage is a person's workflow choice;
  `artifactStateOf` separately describes missing, pending, failed or available results. Landing a
  calculation must not advance the stage or silently approve an estimate. The rules are
  `model/assembly-state.ts` and its tests.
- A part's count per assembly is edited on its assembly's Estimate page only (`setPartCount`). A
  part counted 0 is not made: not priced, ordered or on the documents, and sent no run, except
  one whose size a part made is priced from (below). The last part made can't be counted 0
  (`countRefusal`): No quote leaves the assembly out. A count edit keeps the approval, except a
  part counted again from 0, which is a part added; on a sent revision it asks first
  (`would_unsend`). Deleting a part (`deletePart`) also asks first on a sent revision, and
  confirming unsends it.
- A part cut from a body of its file (its stock a `BodyStock`, `machiningStock.mode` `body`, held
  and saved by Apply as any stock) has its material priced from the size of
  the assembly's part of that body's shape (`server/lib/stock-body-size.ts`). Until that size
  lands it is not priced (`stockSizePending`): approval and sign-off refuse it
  (`stock_size_pending`), the documents leave its assembly out, checkout answers `not_priced`,
  and its state reads not approved (`awaitsStockSize` in `standingsFrom`), so status and lanes
  agree. That source part is usually counted 0, and sized by its shape's free display mesh as it
  lands; a backfilled shape asks for its mesh when first chosen as stock (`sizingMesh`). Only
  where the file has no mesh or it failed (`sizeNeeded`) is its analysis alone sent, billed: at
  its first run, when its body is applied (`measureStockBodies`), or on Try again (`measure`). Never a
  plan, never by a save.
- Plan Part holds constraints, stock, material, machine and crib together in Undo/Redo until
  Apply or Discard. Apply persists them atomically and moves to Review Plan. Review Plan reads
  calculated results. A move alone must not start a metered plan request.
- `fingerprintOf` in `server/lib/plan-hash.ts` identifies planning inputs. Preserve its exclusions
  (such as display names and organization-level profile contents). `part-pipeline.ts` permits
  one run in flight, rechecks saved inputs after it settles, and isolates stale results. A plan
  Toolpath refused because its regions are those of an earlier preparation (`stale_regions`)
  recovers by itself: its part is read again and planned from that (`readAgain`). Toolpath charges
  a part once while its coverage lasts, so this is normally no new charge; a part whose coverage
  has run out is charged as any new read and plan is. It happens once: a plan sent after such a
  read that is refused so again waits for Try again, so nothing loops. Any other failed run of
  unchanged inputs needs an explicit retry.
- Deploys are rolling: pods of two releases share the database. `PlanHierarchyRollout`'s triggers
  keep a pod of the release before `part_plan_drafts.plan` from landing or sending a run of a plan
  it can't read: they refuse its pipeline move as a lost compare-and-set. `parts.pipelineMoves`
  tells the releases apart, so every pipeline move goes through `movePipeline`, which counts it,
  and every part inserted states `pipelineMoves: 1`. The triggers go with the contract migration
  that drops `setups`.
- Replanning replaces plan-derived baseline lines, not user costs, added lines or patches.
  `withoutPlan` means an estimate priced without a plan; it must not masquerade as calculated times.
  Changed times, a part added or deleted, and moving out of Quote take the assembly's approval
  back (`withdrawApproval`) and unsend the revision as required.
- Quote status is derived by `quoteStatus` in `@toolpath/quoting`: new, estimated, sent, won or
  lost. Do not introduce an independently stored status. Check approval, revision stamps and order
  state there.
- `@toolpath/quoting` (`public-packages/quoting`) is the quote lifecycle as plain rules over
  plain data — part state, stage and moves, artifact state, quote status, `documentParts`, revision
  state, expiry and the payment page's status — read by browser and server alike. Its README draws
  the flow. Change a rule there, in the same change as this app and with its Changeset; do not
  copy rules into this app. Database code reads the facts under its locks and asks these rules.
- Plan mode is `@toolpath/plan` (`public-packages/plan`): the constraints, every edit to them
  as one closed list (`DraftAction`, carried out by `applyDraftAction`), the session that holds
  them until Apply (`nextSession`: Undo, Redo, Discard), coverage, face kinds, checks and
  `statementOf`. It speaks the Engine's words (group, assign, done) and gives kinds, not text.
  The Plan page changes the constraints only through `editPlan` (an `action` event) in
  `src/plan/use-plan-draft.ts`; `editInputs` (an `editFields` event) holds material, machine,
  crib, stock and DFM rule sets. This app owns the rest: its draft (`PlanDraft`, `Intent`) in
  `src/plan/plan-draft.ts`, its session rules in `src/plan/intent-session.ts`, its words
  ("setup", "frame", "Pinned", "Ignored") in `src/plan/plan-words.ts`, its face colours in
  `src/plan/face-colors.ts` and its click reading in `src/plan/clicks.ts`.
  `@toolpath/quoting/pipeline` is the server's run rules.
- Scope data to the authenticated organization before lookup. Hold and recheck the revision inside
  write transactions. Stale pages must receive conflicts, not edit a newer revision. Revising
  copies assemblies, then their parts' inputs, estimates and counts, but clears approval on copied
  Quote-stage assemblies. Paid or confirmed-PO revisions remain closed to editing, including after
  a refund.
- Use `src/estimate/domain.ts` and the shared quote/payment pricing helpers for tables, CSV,
  email, PDF and checkout. Each part made is priced at its pieces, and an assembly by one roll-up
  (`assemblyPrice` in `src/quotes/quote-pricing.ts`): its total is its parts' totals to the cent,
  its price each that over its quantity. The Estimate page reads it. Checkout, the PDF, the email
  and the CSV price each part's options with `priceOption` and roll them up with `customerLines`
  (`server/lib/customer-assemblies.ts` builds the assemblies for both), which comes to the same
  total for the option a part starts with. Keep one quote currency and reject
  incompatible totals. Refund/confirmation paths must preserve the payment's recorded prices and
  external side-effect ordering.
- Browser pay requests choose options, never amounts: `selection: Record<partId, { quantityId,
  deliveryId }>` for every part made (`src/pay/pay-order.ts`). The server builds the customer's
  lines from the stored estimates and offers (`priceRevision`), finds the one option the
  selection chooses on every line (`chosenOptions`) and prices it; a removed option, a part left
  out or a body from before quote options answers 400 `incomplete_selection`, and the page
  reloads and asks again. No price per piece, cost line or saving goes to the customer.
  - New payment and purchase-order lines keep one `PaidLine` per chosen line, each `PaidPart`
    with its `quantityId`, `deliveryId`, `delivery: { name, businessDays }` and `note`; `expedite`
    is null. Older stored lines are never rewritten and still read through `paidLineOf`.
    `stillPricedAsOrdered` reprices the stored option keys under the revision hold, so an order
    kept before quote options, or one whose option was removed or re-priced, is refunded or
    refused as `changed`.
  - `quote_revisions.payBy` (`src/quotes/pay-by.ts`) says how the link may be ordered from. The
    server decides and sends `ways: { card, purchaseOrder }`: a card while the revision is
    `payable`, a purchase order while it is open and priced and the shop takes one, both where
    both hold. A purchase order that has arrived stops the card, and closes any card form open.
- Each part carries its own options (`part_estimates.offer`, a `PartOffer`): quantities,
  deliveries and the quantity ×
  delivery pairs offered. `src/quotes/offer.ts` is the one entry point, read by browser and
  server alike, and `normalizeOffer(next, previous)` holds the rules; every write goes through it.
  - A removed option is absent from the data: it cannot be priced or bought, and its typed values
    go with it. A part always offers something: with no option left, every quantity falls back to
    Unspecified lead time, and the first real delivery on a part priced only at Unspecified
    converts those options, keeping each typed total, basis, NRE and note.
  - Every value is stored outright; only `total` and `nre` mean "calculated" when absent.
    Clearing a typed number writes the current default back. A typed total keeps the calculation
    it was typed against (`totalBasis`), and is flagged once that moves by a cent.
  - An offer is null until first saved and is read as `startingOffer` until then, so it follows
    the profile and the assembly's quantity; no GET writes it. The profile's deliveries
    (`estimate_profiles.deliveries`) are copied onto the part by that first save, and later
    profile edits change only defaults, blue and unsaved parts. Ids come from `offer.nextId` and
    are never reused; a save names the `revision` it edited (409 `offer_changed`).
  - `priceOption` scales the one estimate (`optionCostsOf`): material is a cost per piece and
    grows with quantity, setups and per-run lines are charged once, the discount takes per-piece
    machining only, the markup takes everything but NRE. NRE (`estimate_profiles.nre`, the
    `other:nre` line, scope `quote`) is a one-time charge per part, typed over per option.
  - In an assembly each part keeps its own offer. `assemblies.deliveryMode` says whether
    deliveries are set once for every part (`'assembly'`, also while null) or on each part; the
    quote page never writes `assemblies.quantity`. `customerLines` builds what the customer is
    offered: matching parts combine into one assembly line, a part that differs is its own row,
    and nothing is hidden. An offer write keeps the approval and never unsends.
- Draft exports may omit unsigned assemblies; sending a quote requires every included assembly
  signed off (`documentParts`). An assembly of one part ×1 reads on every document exactly as a
  part did; a split one is one line with its parts beside or beneath. The PDF, the email and the
  CSV list every option of every line (`optionsTable` in `src/quote-templates/tables.ts`), with
  its delivery (`deliveryWording`) and its note as text, and never a price per piece. A line with
  more than one option reads "· choose one"; the document then has no grand total
  (`grandTotal: null`), and says to choose and how to accept. Order charges print once.
  `{{items}}` and `{{quotePricing}}` draw that one table; `{{priceBreaks}}`,
  `{{pricingSummary}}` and `{{costBreakdown}}` in a stored template draw nothing. Templates accept the controlled token
  language, never arbitrary stored HTML, scripts or JSX. Keep the template module's public entry
  points (`model.ts`, `editor.ts`, `server.ts`).
- A won revision has a packing slip (`server/lib/packing-slip.ts`, Export → Packing slip): the
  options its customer chose, never a price, a page for each shipment (the lines ordered at one
  number of business days, `packingSlipShipments`) or every item together, as the shop picks on
  export (`PackingSlipLayout`). It reads the kept payment, the confirmed purchase
  order, or `quote_revisions.wonLines`: Won by hand goes through `markQuoteWon`, which keeps the
  option the shop names of every part (409 `choice_needed` with the lines where one has more than
  one option and none is named, nothing moved).
- Public `/pay/:token` access is revision-scoped, not organization authentication. Payment success
  requires server confirmation with Stripe or a verified webhook. Purchase-order uploads enforce
  PDF content and size limits; stored filenames/keys and shop downloads stay server-controlled.
  Quote expiry uses the shared calendar-date rules; internal due dates are not customer deadlines.
- Payments are the `payments` option (`server/lib/payment-setup.ts`): `stripePayments` pays one
  business into its own Stripe account, and none takes no payments. An app that serves many
  businesses adds `payouts` (`server/lib/payouts.ts`), which pay each business into its own account.
  Payouts are asked about a business by its workspace's id, and a `Workspace` holds nothing of
  them. The public entry's `optionsFromEnv` takes `stripePayments` only; a mix that does not fit
  the workspace access is refused at startup. Code asks `installedPayouts()`
  (`server/lib/stripe.ts`), never the deployment.
- The browser starts from `startQuotingApp(slots)` (`src/start.tsx`): the public entry
  `src/main.tsx` passes no slots, and an app built on this one fills them (`src/slots.tsx`: the
  business form's `BusinessPayments` and the `keySignIn` of an app that signs in with a key the
  browser holds). Data requests go through `appFetch` (`src/session.ts`), which sends
  `keySignIn.fetch` where the app has one. `index.html` loads `src/main.tsx`; an app built on this
  one loads its own entry from its own page.

## Integration and coding conventions

One app: React/Vite/React Router in `src/`, Hono/TypeORM/Postgres in `server/`. The `@toolpath/*`
packages come from npm at the exact versions this release was built with; use `@toolpath/ui`,
viewer and domain packages where they fit.

Code that exists only because Toolpath hosts many organizations is not in this package. It is
Toolpath's hosted layer, which is private: it starts this app from its own entries and passes its
parts in as `createQuotingServer` options and `startQuotingApp` slots. This app imports nothing
from it (`oxlint.config.ts`) and never asks whether it is hosted. A deployment of your own plugs in
the same way: through those options and slots, not by editing the app's core.

### Toolpath boundary

- Browser code calls this app's `/api/*` through `src/api.ts`; runtime `@toolpath/api` imports stay
  server-side. Keep Engine client/protocol handling in `server/lib/engine.ts`. CAD bytes intentionally pass through
  this server, then go to the Engine's presigned upload destination.
- `TOOLPATH_API_KEY` serves one organization, which must say how people sign in: the `OIDC_*`
  settings (any OpenID Connect provider; `server/auth/oidc.ts`, `server/routes/auth.ts`) or
  `QUOTING_OPEN_ACCESS=true` (no app authentication: deployments need their own access control).
  Every request validates the key it runs on with Toolpath (`resolveKeyWorkspaceBy` in
  `server/lib/workspaces.ts`), so a revoked key stops on its next request (one already being
  validated can complete; an open event stream re-checks each 15 s keepalive and then ends).
  Concurrent checks of a key share one call, none is cached, and none is paced by the key's budget
  (5 s timeout). Toolpath unreachable is 503, never a local lookup. A
  rejected bearer key is 401 `invalid_api_key`. The server is built by
  `createQuotingServer(options)` (`server/app.ts`): its options (`server/options.ts`;
  `optionsFromEnv()` for the public entry `server/index.ts`, which needs `TOOLPATH_API_KEY`), with
  `auth` built by `server/auth/setup.ts` (the sign-in) and a `WorkspaceAccess` (`auth.access`,
  `server/auth/workspace-access.ts`), are the only sign-in seam; `installAuth` sets them once.
  Code asks the access (`servesOne`, `resolver`, `admission`, `session`, `registerRoutes`), never
  which one it is: the public app's is `singleWorkspace` (`server/auth/single-workspace.ts`). OIDC
  hands on the raw claims and token answer (`SignedIn`) and reads no provider's own claims.
  Requests authenticate through `server/auth` (authenticator, then workspace resolver). OIDC
  browsers carry a `__Host-` session cookie backed by `auth_sessions`; a cookie on an unsafe
  method counts only same-origin. A bearer key there must belong to the configured key's
  organization (else 403). Preserve these distinctions.
- Before changing API shapes, identify the target using non-secret config and installed SDK
  metadata, then check that server's `/v1/openapi.json`. The local default is port 4000. The SDK
  is the installed `@toolpath/api`, generated from the Engine API's contract, which can be ahead of
  the API a deployment calls. Staging compatibility does not establish production
  availability. Check product grants, read/write access and experimental fields too.
- All Engine operations go through the SDK; direct fetches are for presigned artifacts. Preserve
  the deliberate SDK `getPartFeaturesRaw` datasheet adapter; do not generalize it into bypassing
  SDK validation or hand-written API requests. Fix other mismatches through compatible SDKs.
- `ResponseError` is an explicit refusal; `FetchError` means no answer arrived; a decoding failure
  means an answer could not be read. Resend supported metered writes only under the same
  idempotency key and the existing boundary's policy (`server/lib/engine.ts`: once when no answer
  came, and once after a 429's `Retry-After` of a minute or less, `resendSlowed`; and a plan that
  did not go with its analysis, once the analysis lands, under the key made from its job,
  `planKeyOf` — or under another made from its job and the inputs' fingerprint, `editedPlanKeyOf`,
  where that fingerprint differs from the analysis run's, or Toolpath refused the first key
  `idempotency_key_reused`). Do not blindly retry billing
  operations. A persist's run is sent behind its answer (`runForPart`, `sendDetached`): clients
  see the part `sending` on the stream's next pass.
- Toolpath limits each key's requests a minute (`TOOLPATH_API_RATE_LIMIT`, 100). `engineFetch`
  paces every Engine request made with a key at 90% of it (`server/lib/engine-budget.ts`), and a
  429 pauses the key for its `Retry-After`, at most a minute. A request that can wait — a plan's
  progress (once every 15 s per plan), a mesh asked again, a size measured, a job looked at
  between streams — checks `engineBudget.spare` and skips when the key has no room; a 429 on it is
  not asked again before its `Retry-After`. The budget is one process's: replicas serving one key split it.
- Upload acceptance is not completed analysis. An upload is an Engine file (`POST /v1/files`),
  read for its solid bodies; a part is made of each shape marked, and their analyses sent, in
  `server/lib/engine.ts`. This server follows upstream jobs on the Engine's job event streams
  (`server/lib/job-stream.ts`, one per job) only while a quote stream or a read needs it. Nothing
  follows jobs in the background, so an upload nobody looks at is never analysed or billed; a
  file's parts are made on such a look. It publishes app SSE (`part` and `assembly` events);
  browser fetch-based SSE supports Authorization, reconnects and refreshes snapshots. Keep terminal
  failures and transient unavailability distinct, and expose actionable errors.
- Keep permanent IDs and durable artifact copies, not expiring URLs. Never log or commit keys,
  tokens or presigned URLs. Inspect `.env.example`, not private `.env` files.
- Server code logs through `log` from `server/log.ts`, never `console` directly: the logger is
  the `logger` option of `createQuotingServer` (`consoleLogger()` JSON lines without one).
  Messages are fixed sentences; ids go in the context. A failure is logged as
  `...failure(error)` (its name and code lines), never its message. Tests install a fake with
  `installLogger` or spy on `log`.
- An Engine API change reaches this app as a new `@toolpath/api` version; update the app's use of
  it in the same change.

### Planning and viewer

- Keep constraints and calculated results distinct. `classifyFaces` owns coverage semantics;
  ignored faces are region indices with kernel provenance, while pins use feature tags and
  directions. Legacy `done*` names mean ignored regions, not completed machining.
- A machine runs 3 axis, 3+2 or both (`machine_profiles.processes`), and tilts `maxTiltDeg` (null
  without 3+2). Only a 3+2 setup is sent its machine's tilt (`sendsTilt`); a 3 axis setup on a
  tilting machine is sent none, or Toolpath would tilt it itself, so the two are separate groups
  (`setupGroupsOf`). Save refuses only features it puts beyond a setup's tilt
  (`beyond_tilt`, `newlyOutOfReach`); the send refuses any (`outOfReach`), and that refusal, like
  a machine no longer running 3+2, is retryable. A 3+2 machine with no tilt stated tilts 90°
  (`machineTilt` in `@toolpath/quoting/inputs`, `public-packages/quoting/src/inputs/machine-tilt.ts`).
  Old drafts with indexed setups are upgraded with their workspace's machine tilts
  (`upgradeTiltsFor`). A 3+2 setup is one hold, however many tilts. The tilt is profile content:
  not in the fingerprint.
- Stock is a per-part snapshot. Editing a named stock profile must not mutate saved parts.
  Fixed boxes are stored in model coordinates and converted to the first setup's frame when sent;
  upload cannot offer a fixed box before that frame exists. Price the resolved machining blank.
- Every setup and frame row has a colour of its own, one rule wherever a row is drawn
  (`rowColorsOf`, `src/plan/row-colors.ts`); a 3+2 setup shares its frame's facing the way it is
  held. Colours picked for rows (`parts.rowColors`, keyed by setup id or frame id;
  `PUT /api/parts/:id/row-color`) are part-owned presentation preferences: save immediately, copy
  across revisions, respect revision locks, and exclude from planning fingerprints, Apply and
  Undo/Redo. `parts.directionColors`, an earlier release's picks, is read only, as a fallback,
  until the contract migration drops it. Opening a
  setup turns the part to the way it is held, in both stages, without resetting the camera; opening
  a frame (a 3+2 setup's direction, stored with its features of it, or empty until it gets one) keeps its setup's
  orientation and only marks the frame's tool direction. `@toolpath/plan` gives each
  face's kind (`details.faces`) and `src/plan/face-colors.ts` colours and hatches it; keep
  Constraints, Results and DFM meanings distinct.
- Playback belongs to the accepted baseline's `artifactRun` and `artifactPartId`, including revision
  copies. Current plan/job columns and `plannedJobId` are not accepted-result provenance. Isolate
  caches and late responses by run; retain fallback order and distinguish absent artifacts from
  failed/corrupt published checkpoints.
- Keep runtime viewer/Three imports behind the lazy canvas boundary. Memoized `PartViewer` and
  `ViewerCanvas` need stable props/callbacks with exact dependencies. Dispose owned GPU/worker
  resources without disposing shared package geometry or retaining unbounded caches.
- For removal work, read [the material-removal guide](src/viewer/removal/README.md): preserve exact
  stock, residuals, bounded resources, cancellation and attachment/clock gates. It is an approximate
  preview, not CAM verification. Preserve local fixtures. Changes to removal behavior require
  human viewer verification before committing/pushing; jsdom is not WebGL or hardware validation.

### Code and UI

- Pages are addressed by assembly, `/quotes/:id/assemblies/:assemblyId[/plan]?part=<partId>`,
  built with `src/quotes/quote-route.ts`, never by hand. Without `?part=`, a split assembly
  opens its own page on the tab its stage opens: assembly mode on the plan, its quantity, counts
  and roll-up on the estimate. One part ×1 opens on that part, unless its file has bodies not
  quoted (`assemblySplit`), which are marked on its Plan page. Old
  `/quotes/:id/parts/:partId[/:tab]` links are redirected in the browser (`resolvePartRoute`).
- Say "part" where every assembly is a part alone ×1, as before; where a count, sign-off or No
  quote is an assembly's and one is split, say "item" or "assembly" (`itemWord`).
- Prefer `const` arrow functions, `Array<T>`, individual React imports, `import type`, and multiline
  braced conditionals. Use Tailwind for static styling, inline styles for computed values.
- Inspect installed `@toolpath/ui` exports/props before adding controls. Use kit components,
  composition and accessible interaction behavior; avoid nested interactive elements. Direct
  `@base-ui/react` popovers must share the kit's pinned copy (`src/common/base-ui.test.ts`) and
  follow `Modal`'s `dropdownProps` convention. Keep keyboard paths and accessible names.
- Use green (`success`) for the main CTA, teal (`info`) for selection/focus-visible rings and an
  orange dot for unsaved edits. Reserve warning icons for workflow errors, stop signs for DFM,
  calendars for dates, and pie circles for percentages; check/circle means completed/pending.
  Help and messages follow "Messages and help" below. Use kit toggles for tab-like choices, dark
  variants, aligned icons with `shrink-0`, truncated overflow, matching field sizes and a small set
  of text styles.
- Server entities stay server-only; return app-owned DTOs. Register new entities/migrations
  explicitly in `server/data/data-source.ts`, keep `synchronize: false`, and preserve TypeORM's
  decorator compiler settings. A new migration changes the schema the baseline
  (`Baseline1793921127000`) made; never edit the baseline. Entry points load `server/env.ts` before
  configuration consumers.

### Messages and help

Every message has one home. Nothing is written over the part or in a free corner, and nothing
repeats what the screen already shows: a row that goes, a stage that moves and Undo say it.

- Each page has one `MessageSlot` (`src/common/message-slot.tsx`) inside its panels: the head of
  the Plan page's setup tree, the top of the Estimate table, above the assembly estimate.
  Action errors first, then partial success (what did not happen and why), then conditions;
  two at most. What one box says of its own fields or staging (the Plan page's right column, part
  details, pickers) is a `Note` (`src/common/note.tsx`) in that box.
- A failed action points at its error (`Action.describedBy`). A disabled one stays focusable
  and gives its reason on hover, focus and tap: the kit `Button`'s `disabledReason` (`ActionsBar`
  passes it), and a menu item's `description`.
- A refused click or drop says why at the pointer (`FlashChip`). Toasts are for failures the
  person was not watching, with their action, and for effects nothing on screen shows.
- Row conditions and changes the app made by itself are marked on the row. Progress is one
  mark on what is busy. An empty panel is an `EmptyState` with its one action.
- Help is a kit `Tooltip` for a name or short reason, a `HelpPopover` beside a label for a few
  sentences, and a `Tour` from the Help menu. No native `title=` help, no explanatory
  paragraphs. Results away from focus are announced (`useAnnounce`).
- Each fact has one home and the rest link to it. A tooltip names a control or says why it is
  disabled. A `Note` or slot item says what is happening and what to do. A `HelpPopover` says
  what a setting changes in the plan, price or quote: at most three sentences, no steps or
  lists. A tour step says where something is and what it is for, when the screen does not show
  it: its title is the control's on-screen name, its body at most two sentences, at most six
  steps a tour, none that only names a visible button. The documentation (`docs/`) has the
  whole job, every setting and every failure.
- Help in the app makes sense without the documentation; Learn more (`DocsLink`,
  `src/docs/docs-links.ts`) is for more depth. A message that can leave someone stuck links its
  troubleshooting entry, whose heading is the message's own words. Tours open only from Help.
- Use the app's words everywhere (setup, frame, Rules), never code names (folder, DFM flags). A
  change that renames a control or changes what a setting does updates its documentation page,
  tour step and popover in the same change. Every heading a link points at has an explicit
  `{#id}`; `src/docs/docs-links.test.ts` checks every link.
- Copy: condition first, then the fix; sentence case; `…`. Tooltips ≤80 characters, disabled
  reasons ≤60 without a full stop, slot items one sentence ≤120. No echoes ("applied", "saved",
  "deleted"), no "successfully", "please" or "just", no sentence opening "Toolpath is" or
  "This …", no engine words (kernel, artifact, baseline, mesh). Spec-owned strings keep their
  words.

### Checks and workflow

Use the Node and pnpm versions `package.json` names (`engines`, `packageManager`). Run commands in
this folder:

| Purpose                     | Command                                                    |
| --------------------------- | ---------------------------------------------------------- |
| Install locked dependencies | `pnpm install --frozen-lockfile`                           |
| Type-check / tests          | `pnpm check-types` / `pnpm test`                           |
| Build                       | `pnpm build`                                               |
| Lint                        | `pnpm lint`                                                |
| Focused tests               | `pnpm exec vitest run <path>`                              |
| Run the app                 | `pnpm dev:host` (Vite and Hono on the host) / `pnpm start` |
| Migrations                  | `pnpm migrate`                                             |

Lint is the shared, type-aware rule set of the public packages (`@toolpath/dev-config`, with React)
plus the ban on importing a hosted layer. `tsconfig.json` copies the strict settings of
dev-config's base config that those rules assume (`noUncheckedIndexedAccess`,
`exactOptionalPropertyTypes` and others): it cannot extend it, because tsx reads it at runtime
where dev-only packages are not installed. Fix a finding rather than silence it; a disable comment
is for a real false positive and says why (`// oxlint-disable-next-line <rule> -- <reason>`).

The app reads `.env` in this folder ([README](README.md#run-locally)). Tests do not provide live
Engine, Postgres or WebGL verification.

Running your own copy is part of the app: [Dockerfile](Dockerfile), [compose.yaml](compose.yaml)
and [.env.example](.env.example) are what a person who forks it uses
([README](README.md#run-with-docker-compose)). Keep them working with a change to settings,
entries, `files` in `package.json` or the build: `docker compose up --build` here, with a `.env`
that sets `TOOLPATH_API_KEY` and `ARTIFACT_URL_SECRET`. `files` leaves out `dist/`: the image copies
the built browser app from its build stage. A setting with no safe value has no
default (`TOOLPATH_API_KEY`, `ARTIFACT_URL_SECRET`), and the server refuses to start without it.
The app names nothing private, in code, comments or documents: no private package, no column of a
hosted table, no private registry or repository. There is no browser end-to-end test command.

Run focused relevant checks, then the normal gate for feature/server changes. Tests use Node and
jsdom; there is no end-to-end command. Do not claim live API, DB, browser or hardware verification
from mocks. Run migrations only when needed. Flag unrelated defects to the user instead of hiding
new workarounds in documentation or expanding the task.

Preserve unrelated work and make scoped changes. Stage explicit paths. Commit/push only when
requested, including an authorized PR workflow; never add AI attribution, bypass hooks, force-push
or discard work without authorization.

## Documentation and sources

- [README](README.md): what the app is and how to run it. `docs/` is the documentation site
  (VitePress, `pnpm docs:dev`, https://toolpath.github.io/quoting/): a page for each screen and
  each Settings page, troubleshooting, the hosted app, and running your own copy
  ([configuration](docs/configuration.md), [deployment](docs/deployment.md),
  [development](docs/development.md), with the source map). The README's run sections have a
  copy on the site (`docs/getting-started.md`): change them together.
- State/transactions: `@toolpath/quoting` and `@toolpath/plan` (and their READMEs),
  `server/lib/assemblies.ts`,
  `server/lib/plan-hash.ts`, `server/lib/part-plan-drafts.ts`, `server/lib/part-pipeline.ts`,
  `server/lib/quote-writes.ts` and their neighboring tests.
- Pricing/exports: `src/estimate/domain.ts`, `src/quotes/offer.ts`, `src/quotes/quote-lines.ts`,
  `src/quotes/quote-pricing.ts`, `src/quotes/quote-presentation.ts`, `src/pay/pay-order.ts`,
  `src/pay/pay-total.ts`,
  `server/lib/quote-presentation.ts`, `server/lib/pay-lines.ts`, `server/lib/payments.ts` and
  `src/quote-templates/`.
- Geometry/DFM: `server/lib/engine.ts`, `server/lib/part-dfm.ts`, `@toolpath/dfm/model`,
  `classifyFaces` in `@toolpath/plan` and `src/estimate/dfm/`.
- [Developer guides](https://developers.toolpath.com/), [authentication](https://developers.toolpath.com/authentication),
  [SDK installation](https://developers.toolpath.com/sdk-installation): general API integration.
  Exact wire shapes come from the target contract: [production](https://api.toolpath.com/v1/openapi.json)
  or [staging](https://api.staging.toolpath.com/v1/openapi.json). Read installed Toolpath package
  READMEs/exports and SDK `toolpath` metadata before assuming another checkout's features exist here.
