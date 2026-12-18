import { isDeepStrictEqual } from 'node:util'
import type { ToolCrib } from '@toolpath/quoting/inputs'
import type { StockState } from '../../src/plan/plan-draft'
import {
  readDirectionColors,
  readRowColors,
  withRowColor,
  type DirectionColor,
  type RowColor,
} from '../../src/common/direction-colors'
import type { BaseEntity } from 'typeorm'
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity.js'
import { getDb } from '../data/db'
import { Assembly } from '../data/entities/assembly'
import { Part } from '../data/entities/part'
import { measuredSize, stockBodyParts, stockBodySizeOf } from './stock-body-size'
import { PartEstimate } from '../data/entities/part-estimate'
import { QuoteRevision } from '../data/entities/quote-revision'
import { purgePartArtifacts } from './part-artifacts'
import { holdRevision, isRevisionOrdered, unsendForChange, unsendIfEmpty } from './revision-holds'
import { findWorkspacePart } from './workspace-records'
import { captureDimensions } from './part-measurements'
import { partFingerprint, readPlannedDraft } from './plan-hash'
import { partDefaultsFor } from './profile-line-items'
import { blankBaseline, isPlanLineKey } from '../../src/estimate/adapter'
import {
  pruneProfileLinePatches,
  type ProfileLineItem,
} from '../../src/estimate/profile-line-items'
import { baselineRun, type CalculationRun } from '../../src/common/playback-artifacts'
import {
  cribLibraries,
  workspaceCurrency,
  partsPricing,
  type EstimateProfileSummary,
  type MachineProfileSummary,
  type MaterialSummary,
} from './profiles'
import type { PartPricing } from '../../src/estimate/profile-settings'
import { unitsOf } from '../../src/common/implicit-tool-libraries'
import {
  canEstimateWithoutTimes,
  countPerAssembly,
  deleteRefusal,
  piecesOf,
  type PartState,
} from '@toolpath/quoting'
import { afterPartDeleted, moveAssemblyToEstimate } from './assemblies'
import { isWaitingPart, movePipeline, partStateFor, reconcile, runForPart } from './part-pipeline'
import { recountWithout, writeRecount } from './stock-bodies'
import type { PartDfm } from '../../src/common/dfm-flags'
import { isDfmStale } from './part-dfm'
import type { DeliveryMode, PartOffer } from '../../src/quotes/offer'

/**
 * A part's estimate: reading it, saving edits to it, and refreshing the analysis behind it.
 *
 * Every function reaches the part through its revision and quote so the workspace check cannot be
 * skipped — a part id alone says nothing about who owns it — and refuses a locked revision, for
 * the same reason estimating does: a superseded revision is a record of what was priced.
 */

export interface EstimateStatePayload {
  artifactRun: CalculationRun | null
  revisionId: string
  /** Its stock: a policy, or the body of its file it is cut from (`stock.policy.mode` 'body'). */
  stock: StockState
  /**
   * With a stock body, the size of the assembly's part of its shape (`stockBodySizeOf`): what the
   * material is priced from. Null with none, or where that part is not measured yet.
   */
  stockBodySizeMm: { length: number; width: number; height: number } | null
  /** Its assembly, and the part's count in it. */
  assemblyId: string
  /** How many assemblies are quoted. */
  assemblyQuantity: number
  /** The part's count per assembly (`countPerAssembly`), its shape's, and the shop's override. */
  count: number
  shapeCount: number
  stockBodiesTaken: number
  countOverride: number | null
  /** The pieces the estimate is priced for: assemblies × count (`piecesOf`). */
  quantity: number
  feedOverride: number | null
  patches: Record<string, unknown>
  userLines: Array<unknown>
  defaultLineItems: Array<ProfileLineItem>
  baseline: Record<string, unknown> | null
  baselineFetchedAt: string | null
  /** When its assembly's estimate was approved, or null. */
  completedAt: string | null
  /** Whether this part's revision is closed — superseded or paid for — and so read-only. */
  locked: boolean
  /**
   * What this part is quoted with and how it is priced — its own estimate profile, or else its
   * quote's (`partsPricing`) — resolved for the browser.
   *
   * Sent whole rather than as ids, because every render needs the material, the rate and the
   * currency, and a second round trip for them would leave the table briefly priced at something
   * else. Null for one that is missing — it was deleted — which falls back to the defaults.
   */
  estimateProfile: EstimateProfileSummary | null
  /** Its own estimate profile, in place of its quote's, or null where it follows the quote's. */
  ownEstimateProfileId: string | null
  /** What it is cut from, or null for none. */
  material: MaterialSummary | null
  /** The machine it runs on, or null for none. */
  machineProfile: MachineProfileSummary | null
  /** How long a tool change takes on each machine its setups run on, by the machine's id. */
  toolChangeSecondsByMachine?: Record<string, number> | undefined
  /** Its tool crib: the tool libraries its tools come from. */
  toolCrib: ToolCrib
  /** The workspace's currency, which every price on the part is in. */
  currency: string
  /** The system its tools come in — its tool crib's — which its page opens in. */
  toolUnits: 'in' | 'mm' | null
  /**
   * The part's bounding box in inches, or null before its analysis has measured one.
   *
   * What the stock line weighs. It is the part's own box rather than a stock size, because this
   * app has no stock model — so it is the smallest block the part could come out of, with no
   * machining allowance in it. A shop that saws oversize is quoting under, and the line's
   * quantity is typed over like any other cell when they do.
   */
  sizeMm: { length: number; width: number; height: number } | null
  /** Where the part stands (`@toolpath/quoting`, part-state): what the page shows and allows. */
  state: PartState
  /**
   * Its DFM flags as last checked, and whether the shop's rules have changed since — or null for a
   * part never checked.
   */
  dfm: (PartDfm & { stale: boolean }) | null
  /** Its saved options, or null until first saved: readers then compute its starting offer. */
  offer: PartOffer | null
  /** Where its assembly's deliveries are set, or null while nobody has been asked. */
  deliveryMode: DeliveryMode | null
}

export type EstimateFailure = 'not_found' | 'locked'

/**
 * Estimate columns as TypeORM writes them. Its write types cannot take a JSON column's `unknown`
 * values, so they are asserted here, once.
 */
const estimateColumns = (
  fields: Partial<Omit<PartEstimate, keyof BaseEntity>>,
): QueryDeepPartialEntity<PartEstimate> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeORM's QueryDeepPartialEntity cannot take a jsonb column's unknown values; these are PartEstimate's own columns
  fields as QueryDeepPartialEntity<PartEstimate>

/**
 * Whether the part's revision is closed to editing: superseded by a newer one, or ordered. Both
 * make it the record of something — what was offered, or what was bought — and both answer
 * `locked`.
 */
export const isClosed = async (part: Part): Promise<boolean> =>
  part.revision.lockedAt !== null || isRevisionOrdered((await getDb()).manager, part.revisionId)

/** Three `numeric` columns as one box, or null unless all three have been measured. */
export const sizeOf = measuredSize

const toPayload = (
  estimate: PartEstimate | null,
  locked: boolean,
  profiles: PartProfiles,
  part: Part,
  state: PartState,
  dfm: EstimateStatePayload['dfm'],
  stockBodySizeMm: EstimateStatePayload['stockBodySizeMm'],
): EstimateStatePayload => ({
  artifactRun: baselineRun(estimate?.baseline ?? null),
  revisionId: part.revisionId,
  stock: {
    policy: part.machiningStock ?? null,
    profileId: part.stockProfileId ?? null,
    version: part.stockVersion,
  },
  stockBodySizeMm,
  assemblyId: part.assemblyId,
  assemblyQuantity: part.assembly.quantity,
  count: countPerAssembly(part),
  shapeCount: part.shapeCount,
  stockBodiesTaken: part.stockBodiesTaken,
  countOverride: part.countOverride,
  quantity: piecesOf(part.assembly.quantity, part),
  patches: estimate?.patches ?? {},
  feedOverride: estimate?.feedOverride == null ? null : Number(estimate.feedOverride),
  userLines: estimate?.userLines ?? [],
  defaultLineItems: estimate?.defaultLineItems ?? [],
  baseline: estimate?.baseline ?? null,
  baselineFetchedAt: estimate?.baselineFetchedAt?.toISOString() ?? null,
  completedAt: part.assembly.completedAt?.toISOString() ?? null,
  locked,
  estimateProfile: profiles.pricing.estimate,
  ownEstimateProfileId: part.estimateProfileId,
  material: profiles.pricing.material,
  machineProfile: profiles.pricing.machine,
  toolChangeSecondsByMachine: profiles.pricing.toolChangeSecondsByMachine,
  toolCrib: part.toolCrib,
  currency: profiles.pricing.currency,
  toolUnits: profiles.toolUnits,
  sizeMm: sizeOf(part),
  state,
  dfm,
  offer: estimate?.offer ?? null,
  deliveryMode: part.assembly.deliveryMode ?? null,
})

/** The estimate as the page reads it, with what it is priced with and whether its plan changed. */
const payloadFor = async (
  estimate: PartEstimate | null,
  locked: boolean,
  workspaceId: string,
  part: Part,
): Promise<EstimateStatePayload> =>
  toPayload(
    estimate,
    locked,
    await profilesFor(workspaceId, part, estimate),
    part,
    await partStateFor(part),
    estimate?.dfm
      ? { ...estimate.dfm, stale: await isDfmStale(workspaceId, part, estimate.dfm) }
      : null,
    stockBodySizeOf(part, await stockBodyParts([part])),
  )

/** What a part is priced with, and the system its tools come in. */
interface PartProfiles {
  /** Its rates, material and machine as summaries, and the workspace's currency. */
  pricing: PartPricing
  /** The system its tool crib works in, or null with an empty crib. */
  toolUnits: 'in' | 'mm' | null
}

const profilesFor = async (
  workspaceId: string,
  part: Part,
  estimate: PartEstimate | null,
): Promise<PartProfiles> => {
  // Priced as the documents and checkout price it: at its own profile, or its revision's.
  const pricings = await partsPricing(
    workspaceId,
    [part],
    new Map(estimate ? [[part.id, estimate]] : []),
    part.revision.estimateProfileId,
    await workspaceCurrency(workspaceId),
  )
  const libraries = await cribLibraries(workspaceId, part.toolCrib)
  const pricing = pricings.get(part.id)
  if (pricing === undefined) {
    throw new Error('A part was priced without its pricing')
  }
  return {
    pricing,
    toolUnits: libraries.length > 0 ? unitsOf(libraries.map((library) => library.settings)) : null,
  }
}

/**
 * The estimate for a part, or an empty one.
 *
 * A part with no row yet reads as an untouched estimate rather than a 404: the estimate is a
 * property of the part, so it exists from the moment the part does — the row is only created when
 * there is something to store.
 */
export const getPartEstimate = async (
  workspaceId: string,
  partId: string,
  /** Only used to measure a part that has never been measured; the read itself needs no key. */
  apiKey?: string,
): Promise<EstimateStatePayload | EstimateFailure> => {
  // A read of a part waiting on Toolpath moves it on first, so what it answers is where it stands.
  const waiting = await findWorkspacePart(workspaceId, partId)
  if (waiting && apiKey && isWaitingPart(waiting)) {
    await reconcile(workspaceId, partId, apiKey)
  }
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  /*
    Reading a part is also a chance to measure it, if nothing has yet.
    
    There is no one moment when a part is measured — the mesh can be missing, the rate limiter can
    refuse, a request can fail — so instead of a single attempt at a chosen moment, every read of a
    part that has no size tries again. {@link MEASURE_INTERVAL_MS} keeps that from being a request
    per read, and the part page asks periodically while a size is missing, which is what turns
    "eventually" into "within half a minute" for the page somebody is actually looking at.

    A local read, though: this only reaches Toolpath for a part nothing has measured. The size
    itself lives in this app's own `parts` row from then on.
  */
  if (apiKey) {
    captureDimensions(part, apiKey)
  }
  const estimate = await PartEstimate.findOne({ where: { partId } })
  return payloadFor(estimate, await isClosed(part), workspaceId, part)
}

export interface EstimatePatch {
  feedOverride?: number | null
  patches?: Record<string, unknown>
  userLines?: Array<unknown>
  /**
   * The part's own estimate profile, or null to follow its revision's; checked against the
   * workspace by the route. A profile change that replaces applied default rows requires a draft
   * revision.
   */
  estimateProfileId?: string | null
}

/**
 * Save edits to a part's estimate, creating the row on first write, or set the estimate profile it
 * is priced at. Its quantity and approval are its assembly's, written by the assembly's own routes
 * (`server/routes/assemblies.ts`).
 *
 * Each field is replaced wholesale rather than merged. The browser holds the whole edit document
 * and sends what it has, so a line reset to its baseline arrives as a *missing* key — a merge
 * would keep the old override and make resetting impossible.
 */
export const savePartEstimate = async (
  workspaceId: string,
  partId: string,
  input: EstimatePatch,
): Promise<
  EstimateStatePayload | EstimateFailure | 'not_in_estimate' | 'sent_default_line_items'
> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  const changes: EstimatePatch = {}
  if (input.patches !== undefined) {
    changes.patches = input.patches
  }
  if (input.userLines !== undefined) {
    changes.userLines = input.userLines
  }
  if (input.feedOverride !== undefined) {
    changes.feedOverride = input.feedOverride
  }
  const db = await getDb()
  const saved = await db.transaction(
    async (
      manager,
    ): Promise<true | EstimateFailure | 'not_in_estimate' | 'sent_default_line_items'> => {
      if ((await holdRevision(manager, part.revisionId)) !== 'open') {
        return 'locked'
      }
      const current = await manager.findOneBy(Part, { id: partId })
      if (!current) {
        return 'not_found'
      }
      const assembly = await manager.findOneByOrFail(Assembly, { id: current.assemblyId })
      // The estimate is edited in Estimate only: a part still in Plan has no estimate to write yet,
      // and one in Quote was signed off as it stands.
      const edits = Object.keys(changes).length > 0
      if (edits && assembly.stage !== 'estimate') {
        return 'not_in_estimate'
      }
      const estimate = await manager.findOneBy(PartEstimate, { partId })
      let defaultLineItems: Array<ProfileLineItem> | undefined
      if (
        input.estimateProfileId !== undefined &&
        input.estimateProfileId !== current.estimateProfileId
      ) {
        if (estimate?.baseline) {
          const revision = await manager.findOneByOrFail(QuoteRevision, { id: current.revisionId })
          const inherited = revision.estimateProfileId
          if ((input.estimateProfileId ?? inherited) !== (current.estimateProfileId ?? inherited)) {
            const next = await partDefaultsFor(
              manager,
              workspaceId,
              current.revisionId,
              input.estimateProfileId ?? inherited,
            )
            if (!isDeepStrictEqual(estimate.defaultLineItems, next)) {
              if (revision.sentAt) {
                return 'sent_default_line_items'
              }
              defaultLineItems = next
            }
          }
        }
        await manager.update(Part, { id: partId }, { estimateProfileId: input.estimateProfileId })
      }
      // A profile alone never creates an estimate. The snapshot starts with the first baseline.
      if (!edits && defaultLineItems === undefined) {
        return true
      }
      const patches = changes.patches ?? estimate?.patches
      const { feedOverride, ...edited } = changes
      const fields = estimateColumns({
        ...edited,
        ...(feedOverride === undefined ? {} : { feedOverride: feedOverride?.toFixed(3) ?? null }),
        ...(defaultLineItems === undefined ? {} : { defaultLineItems }),
        ...((changes.patches !== undefined || defaultLineItems !== undefined) &&
          patches && {
            patches: pruneProfileLinePatches(
              patches,
              defaultLineItems ?? estimate?.defaultLineItems ?? [],
            ),
          }),
      })
      if (!estimate) {
        await manager.insert(PartEstimate, { partId, ...fields })
      } else {
        await manager.update(PartEstimate, { partId }, fields)
      }
      return true
    },
  )
  return saved === true ? getPartEstimate(workspaceId, partId) : saved
}

/** What an estimate without times starts from: nothing of the plan's, or the last times it had. */
export type WithoutTimesSource = 'blank' | 'previous'

/**
 * Price a part stuck planning without its machining times — somebody's way past times that will
 * not come.
 *
 * The part leaves the job it waits on (`pipelineJobId` null), so nothing polls it and nothing
 * Toolpath answers for that job lands on it: the job's own landing needs the part still on it. It
 * moves to Estimate, to be approved as any other. `blank` replaces the plan's lines — machining
 * time and setup charges, and the edits on them — with none, to fill in by hand; `previous` keeps
 * the last times it had. Either way the person's own lines (materials, other costs, lines they
 * added) are kept, and the baseline says it was priced without a plan (`withoutPlan`) until a
 * plan's own times replace it.
 *
 * The baseline is stamped with the fingerprint of the inputs as they stand: an estimate of them,
 * though no plan of them. Replanning later is an edit to those inputs, as ever. A sent revision is
 * unsent, once the person agrees (`would_unsend` until then).
 */
export const estimateWithoutTimes = async (
  workspaceId: string,
  partId: string,
  source: WithoutTimesSource,
  unsend: boolean,
): Promise<
  EstimateStatePayload | EstimateFailure | 'not_stuck' | 'no_previous' | 'would_unsend'
> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  const db = await getDb()
  const done = await db.transaction(
    async (
      manager,
    ): Promise<true | EstimateFailure | 'not_stuck' | 'no_previous' | 'would_unsend'> => {
      if ((await holdRevision(manager, part.revisionId)) !== 'open') {
        return 'locked'
      }
      const current = await manager.findOneBy(Part, { id: partId })
      if (!current) {
        return 'not_found'
      }
      // A send on its way holds the part under its hold, not a job: taking the part off it would
      // leave the job Toolpath takes, billed, followed by nothing.
      if (
        current.pipeline === 'sending' ||
        !canEstimateWithoutTimes(await partStateFor(current, manager))
      ) {
        return 'not_stuck'
      }
      const estimate = await manager.findOneBy(PartEstimate, { partId })
      if (source === 'previous' && !estimate?.baseline) {
        return 'no_previous'
      }
      const unsent = await unsendForChange(manager, part.revisionId, unsend)
      if (unsent !== true) {
        return unsent
      }
      // Off the job it waits on, from that job only: a plan landing at this moment wins, or loses.
      const moved = await movePipeline(manager, partId, current.pipelineJobId, {
        pipeline: 'ready',
        jobId: null,
      })
      if (!moved) {
        return 'not_stuck'
      }
      const patches = estimate?.patches ?? {}
      const draft = await readPlannedDraft(current, manager)
      const fields = estimateColumns({
        baseline: {
          ...(source === 'previous' && estimate?.baseline
            ? estimate.baseline
            : blankBaseline(current.enginePartId ?? '', current.planId ?? '')),
          withoutPlan: true,
          fingerprint: partFingerprint(current, draft),
        },
        ...(!estimate?.baseline && {
          defaultLineItems: await partDefaultsFor(
            manager,
            workspaceId,
            current.revisionId,
            current.estimateProfileId,
          ),
        }),
        baselineFetchedAt: new Date(),
        patches:
          source === 'previous'
            ? patches
            : Object.fromEntries(Object.entries(patches).filter(([key]) => !isPlanLineKey(key))),
      })
      if (!estimate) {
        await manager.insert(PartEstimate, { partId, ...fields })
      } else {
        await manager.update(PartEstimate, { partId }, fields)
      }
      // Priced: its assembly moves on to Estimate as its parts allow, its approval taken back.
      await moveAssemblyToEstimate(manager, current.assemblyId)
      return true
    },
  )
  return done === true ? getPartEstimate(workspaceId, partId) : done
}

/**
 * Rename a part.
 *
 * Refused on a locked revision, like every other part write. The name is the line item on the
 * quote document, so it is part of what was offered rather than a private label.
 *
 * Nothing is renamed at Toolpath: the part there is identified by the file that was uploaded, and
 * what a shop calls it is this app's business.
 */
export const renamePart = async (
  workspaceId: string,
  partId: string,
  name: string,
): Promise<true | EstimateFailure> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  const db = await getDb()
  return db.transaction(async (manager) => {
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return 'locked' as const
    }
    const result = await manager.update(Part, { id: partId }, { name })
    return result.affected !== undefined && result.affected !== 0 ? true : ('not_found' as const)
  })
}

/**
 * Pick the colour one of a part's setup or frame rows is drawn in (`row`: a setup's id, or a
 * frame's) — or, with null, give it back its own — and answer every row colour the part now has.
 * Held as a rename is: the revision held and only its own column written, read again under the
 * hold so a pick made in another tab stands. Refused on a locked revision. A row the saved plan
 * does not have is taken too: one added in the browser has not been applied yet. `from`, a row
 * whose colour this one takes — an empty frame turned, its id with it — is cleared in the same
 * write. Past `MAX_DIRECTION_COLORS` the colours set longest ago go (`withRowColor`). Not the
 * plan's: no fingerprint moves, and nothing is sent.
 */
export const setRowColor = async (
  workspaceId: string,
  partId: string,
  row: string,
  color: number | null,
  from?: string,
): Promise<Array<RowColor> | EstimateFailure> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  const db = await getDb()
  return db.transaction(async (manager) => {
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return 'locked' as const
    }
    const stored = await manager.findOneBy(Part, { id: partId })
    if (!stored) {
      return 'not_found' as const
    }
    const kept = readRowColors(stored.rowColors).filter((each) => each.row !== from)
    const colors = withRowColor(kept, row, color)
    await manager.update(Part, { id: partId }, { rowColors: colors })
    return colors
  })
}

/**
 * The part's direction colours as stored, for a tab of the previous release picking one: checked as
 * that release's write was — the workspace's part, its revision held open — and nothing written.
 */
export const storedDirectionColors = async (
  workspaceId: string,
  partId: string,
): Promise<Array<DirectionColor> | EstimateFailure> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  const db = await getDb()
  return db.transaction(async (manager) => {
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return 'locked' as const
    }
    const stored = await manager.findOneBy(Part, { id: partId })
    return stored ? readDirectionColors(stored.directionColors) : ('not_found' as const)
  })
}

/** A delete refused: it would leave its assembly only parts counted 0 (`deleteRefusal`). */
export interface DeleteRefusal {
  error: 'only_unmade_left'
  message: string
}

/**
 * Remove a part from its quote, with the estimate made against it.
 *
 * Refused on a locked revision, like every other part write: a superseded revision is the record
 * of what was quoted, and taking a part out of it would make it a record of something else. It
 * changes what a sent revision offers, so it is asked about first (`would_unsend`) and unsent with
 * `unsend`. The last part takes its assembly with it.
 *
 * Held as a count edit is, and the assembly's other parts recounted as they stand without it
 * (`recountWithout`): a body it was cut from counts again, and a part cut from a body of its shape
 * keeps it. Refused where only parts counted 0 would be left (`deleteRefusal`). A part counted
 * again from 0 is a part added: any delete takes the approval back already, and once committed
 * that part is asked for the run its inputs need, as a count edit asks.
 *
 * Nothing is deleted at Toolpath. The part there is what the analysis and the machining times
 * belong to, it is shared with any newer revision that copied this part forward, and it is not
 * this app's to destroy.
 */
export const deletePart = async (
  workspaceId: string,
  apiKey: string,
  partId: string,
  unsend: boolean,
): Promise<true | EstimateFailure | DeleteRefusal | 'would_unsend'> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  const db = await getDb()
  const deleted = await db.transaction(
    async (manager): Promise<Array<string> | EstimateFailure | DeleteRefusal | 'would_unsend'> => {
      if ((await holdRevision(manager, part.revisionId)) !== 'open') {
        return 'locked'
      }
      const parts = await manager.find(Part, {
        select: {
          id: true,
          shapeIndex: true,
          shapeCount: true,
          countOverride: true,
          unmarked: true,
          machiningStock: true,
          stockBodiesTaken: true,
        },
        where: { assemblyId: part.assemblyId },
      })
      if (!parts.some((row) => row.id === partId)) {
        return 'not_found'
      }
      const recounted = recountWithout(parts, partId)
      const refused = deleteRefusal(
        recounted.map((each) => ({ partId: each.part.id, count: each.after })),
        partId,
      )
      if (refused) {
        return { error: 'only_unmade_left', message: refused }
      }
      const unsent = await unsendForChange(manager, part.revisionId, unsend)
      if (unsent !== true) {
        return unsent
      }
      await manager.delete(PartEstimate, { partId })
      await manager.delete(Part, { id: partId })
      const counted = await writeRecount(manager, recounted)
      // The last part of an assembly takes it with it; otherwise its approval is taken back.
      await afterPartDeleted(manager, part.assemblyId)
      // Losing the last part unquotes and unsends the revision.
      await unsendIfEmpty(manager, part.revisionId)
      return counted
    },
  )
  if (!Array.isArray(deleted)) {
    return deleted
  }
  // The part's stored artifacts, once its row is gone — best-effort, after the commit.
  await purgePartArtifacts(workspaceId, [partId])
  for (const id of deleted) {
    const after = await findWorkspacePart(workspaceId, id)
    if (after) {
      await runForPart(workspaceId, apiKey, after)
    }
  }
  return true
}
