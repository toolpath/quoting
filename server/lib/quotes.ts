import type { PlanDirection } from '@toolpath/plan'
import type { AssemblyDefaults } from './plan-hash'
import { In, IsNull, Not } from 'typeorm'
import { payByOf, type PayBy } from '../../src/quotes/pay-by'
import {
  readDirectionColors,
  readRowColors,
  type DirectionColor,
  type RowColor,
} from '../../src/common/direction-colors'
import { getDb } from '../data/db'
import type { Customer } from '../data/entities/customer'
import { Workspace } from '../data/entities/workspace'
import { contactName, displayName } from '../../src/common/customer-name'
import { captureDimensions } from './part-measurements'
import type { Part } from '../data/entities/part'
import { AssemblyShape } from '../data/entities/assembly-shape'
import { bodyStockOf, stockBodyIndexOf, type ToolCrib } from '@toolpath/quoting/inputs'
import {
  countPerAssembly,
  partMarked,
  type ArtifactState,
  type PartStage,
  type PartState,
  type QuoteStatus,
} from '@toolpath/quoting'
import { toLeadTime, type LeadTime } from '../../src/quotes/lead-time'
import { hasPlanned, partStandingsFor, resultsVersionOf, type PartStanding } from './part-pipeline'
import { flaggedParts } from './part-flags'
import { partsForRevisions, statusOf, type PartStandings } from './revision-status'
import { partlessShapes, stockShapeOf, stockSizePending, type Shaped } from './stock-body-size'
import { dfmSummaries } from './part-dfm'
import type { DfmSummary } from '../../src/common/dfm-flags'
import { EstimateProfile } from '../data/entities/estimate-profile'
import { MachineProfile } from '../data/entities/machine-profile'
import { Quote } from '../data/entities/quote'
import { QuotePayment } from '../data/entities/quote-payment'
import { QuoteRevision } from '../data/entities/quote-revision'
import { containsPattern, PAGE_SIZE, pageCountFor } from './paging'
import { estimateProfiles } from './profiles'
import { businessReady, toPaymentSummary, type PaymentSummary } from './payments'
import { purchaseOrderFor, type PurchaseOrderSummary } from './purchase-orders'
import { orderedRevisionIds } from './revision-holds'
import { paymentsEnabled } from './stripe'
import { tagsForQuotes } from './tags'
import type { TagSummary } from '../../src/common/tags'
import type { ListStatus } from '../../src/quotes/quote-filters'

export interface PartSummary {
  id: string
  /**
   * What the part's calculated results — its plan, estimate, checks and saved folders — are of, as
   * an opaque token (`resultsVersionOf`): another, and a page reads them again.
   */
  resultsVersion: string
  /** Stock write version, used to refresh other tabs even when the derived state is unchanged. */
  stockVersion: number
  /** Toolpath is analyzing directions added to the part (`requestDirections`). */
  directionsPending: boolean
  /** The directions asked for and not settled yet, exactly as sent (`requestDirections`). */
  directionsAsked: Array<PlanDirection>
  /** How many of those analyses have ended: the part's report changed with each. */
  directionsVersion: number
  /** The colours releases before row colours picked for the part's directions: a fallback. */
  directionColors: Array<DirectionColor>
  /** The colours picked for the part's setup and frame rows. */
  rowColors: Array<RowColor>
  /** Toolpath has planned the part's setups, their times still to come (`hasPlanned`). */
  planned: boolean
  name: string
  material: string | null
  finish: string | null
  /** Formatted bounding box, e.g. `31.75 x 11.43 x 15.75 mm`, or null when unmeasured. */
  size: string | null
  /** The same bounding box as raw mm, so the client can show it in the reader's chosen units. */
  sizeMm: { length: number; width: number; height: number } | null
  /** The machine this part runs on, or null when it has none. */
  machineProfileName: string | null
  /**
   * The estimate profile it is priced at — its own, else its quote's (`partsPricing`) — or null for
   * the built-in rates.
   */
  estimateProfileName: string | null
  /**
   * What it is quoted with, so the parts list can show which is chosen in its dropdowns. Null when
   * the part has none, or the one it had was deleted.
   */
  materialId: string | null
  machineProfileId: string | null
  /** Its tool crib, so a dropdown can send the part's inputs whole. */
  toolCrib: ToolCrib
  /** The stage its assembly was moved to: Plan, Estimate or Quote (`assemblies.stage`). */
  stage: PartStage
  /**
   * Where it stands (`@toolpath/quoting`, part-state): at Toolpath, and in being signed off. Every page
   * shows and allows what this says, and nothing else.
   */
  state: PartState
  /** Whether its plan, and its estimate, are of its inputs as they stand (`artifactStateOf`). */
  plan: ArtifactState
  estimate: ArtifactState
  /** Its assembly left off the quote: not priced, not counted toward its status, not on the document. */
  noQuote: boolean
  /** The uploaded file it is one shape of, whose stage, approval and No quote are the part's. */
  assemblyId: string
  /** Its assembly's name and quantity, in assemblies: what the quote document groups it under. */
  assemblyName: string
  assemblyQuantity: number
  /**
   * What the setups made in its assembly's parts' plans start with: the machine (null for
   * none), the tool crib and the workholding (null for a vise). Set with
   * `PUT /api/assemblies/:id/defaults`.
   */
  assemblyDefaults: AssemblyDefaults
  /** How many of the file's bodies are its shape, the shop's count in their place, and the count. */
  shapeCount: number
  /** Its shape's bodies used as stock by parts of the assembly: off its default count. */
  stockBodiesTaken: number
  /**
   * Cut from a body of its file whose part (its shape's) has no size yet (`stockSizePending`): its
   * material can't be priced, so it is not priced, and its assembly can't be approved, sent or
   * ordered until that size lands.
   */
  stockSizePending: boolean
  /**
   * The assembly's part its material is priced from, where it is cut from a body of its file: that
   * body's shape's part (`stockShapeOf`). Null for a part priced from its policy.
   */
  stockShapePartId: string | null
  /** The body of its file its stock is (`BodyStock`), or null for a stock policy. */
  stockBodyIndex: number | null
  countOverride: number | null
  /**
   * Not marked a part by the shop (`partMarked`): a body of its file, not quoted, so counted 0.
   * Tells a body from a part marked and counted 0.
   */
  unmarked: boolean
  /**
   * Its assembly's bodies not quoted: the shapes of its file with no part, and its parts not marked
   * (`partMarked`), that can be marked — not a shape Toolpath made no part of — and are not a part
   * marked's stock (`bodiesUnmarkedOf`). The same on every part of the assembly; above 0, its pages
   * keep the assembly's tree, where they are marked, though one part ×1 is marked.
   */
  assemblyBodiesUnmarked: number
  count: number
  /** Flagged for a look: its note is read with the revision's flags, where it is shown. */
  flagged: boolean
  /** What its DFM flags come to, or null for a part never checked. */
  dfm: DfmSummary | null
  /** What Toolpath calls this part and the analysis queued for it, when it came from an upload. */
  enginePartId: string | null
  analysisJobId: string | null
  sourceFilename: string | null
}

export interface RevisionSummary {
  id: string
  number: number
  /** Closed to editing: every revision but the newest, and any the customer has paid for. */
  locked: boolean
  createdAt: string
}

/** A customer as every page shows them. */
export interface CustomerSummary {
  id: string
  firstName: string | null
  lastName: string | null
  companyName: string | null
  /** The one line that stands for them — the company, or the person when there is none. */
  name: string
  /** The person to address, or null when only a company is known. */
  contact: string | null
  email: string | null
  phone: string | null
  address: string | null
}

export interface QuoteSummary {
  id: string
  /** Null when the shop has not numbered this quote; the UI says so rather than inventing one. */
  reference: string | null
  customer: CustomerSummary
  status: QuoteStatus
  /** The revision its parts are on — the open one, or the one chosen — or null with none. */
  revisionId: string | null
  /** How many parts it has marked (`partMarked`): a body not marked is not counted. */
  partCount: number
  /** The first few parts, for the row's thumbnails; the rest are counted as "+ N more". */
  parts: Array<PartSummary>
  createdAt: string
  dueAt: string | null
  /** The last day the offer stands, or null when it has no end. */
  expiresAt: string | null
  /** The quote's own, whichever revision is shown. */
  tags: Array<TagSummary>
}

export interface QuoteDetail extends QuoteSummary {
  /**
   * Who the quote is from, as it appears on the document. The workspace's, not the quote's — every
   * quote a shop sends carries the same letterhead, so it is stored once and read here.
   */
  fromName: string | null
  fromAddress: string | null
  /** A note to the customer, belonging to this revision. */
  customerNote: string | null
  /** How this revision presents its prices, or null when the shop has not chosen. */
  pricing: Record<string, unknown> | null
  /** Charges quoted for the order rather than for a part on it: shipping, fees, tooling. */
  lineItems: Array<unknown>
  jobDefaultsVersion?: number
  /** The lead time this revision offers, and the faster ones on sale, or null when none is quoted. */
  leadTime: LeadTime | null
  /** Every revision, oldest first — what the revision picker lists. */
  revisions: Array<RevisionSummary>
  /** The one being looked at. Its parts are the `parts` above and its stamps the ones below. */
  revision: RevisionSummary
  sentAt: string | null
  /** Whether this deployment can take payment at all — its Stripe keys are set. */
  paymentsEnabled: boolean
  /**
   * Whether this business can take payment now. Self-hosted, the same as enabled; hosted, also
   * that the business has finished setting up with Stripe.
   */
  paymentsReady: boolean
  /** How the customer may order from this revision's link. */
  payBy: PayBy
  /** The secret in this revision's payment link, or null until somebody has asked for one. */
  payToken: string | null
  /** The payment recorded against this revision, with what was chosen, or null while it is unpaid. */
  payment: PaymentSummary | null
  /** The purchase order a customer uploaded for this revision, or null when there is none. */
  purchaseOrder: PurchaseOrderSummary | null
  /** The estimate profile this revision is priced at, or null for the built-in rates. */
  estimateProfile: { id: string; name: string } | null
  /** How many of its parts are priced at a profile of their own, other than {@link estimateProfile}. */
  partsOnOtherProfile: number
  /**
   * The email template it is sent with — its estimate profile's — or null for the workspace's
   * default.
   */
  templateId: string | null
}

const trimNumeric = (value: string | null): string | null =>
  value === null ? null : String(Number(value))

/** `31.75 x 11.43 x 15.75 mm`, or null unless all three dimensions are known. */
const formatSize = (part: Part): string | null => {
  const dimensions = [part.length, part.width, part.height].map(trimNumeric)
  return dimensions.every((value) => value !== null) ? `${dimensions.join(' x ')} mm` : null
}

/** The bounding box as raw mm numbers, or null unless all three are known. */
const rawSize = (part: Part): { length: number; width: number; height: number } | null => {
  const values = [part.length, part.width, part.height].map((value) =>
    value === null ? null : Number(value),
  )
  const [length, width, height] = values
  return isKnown(length) && isKnown(width) && isKnown(height) ? { length, width, height } : null
}

/** A side that has been measured to a finite number. */
const isKnown = (side: number | null | undefined): side is number =>
  side !== null && side !== undefined && Number.isFinite(side)

/**
 * The names of the machines these parts run on, by id, in one query.
 *
 * Names rather than the whole rows: the parts list says what a part runs on, and the numbers behind
 * that live on the estimate, where they can be changed.
 */
const machineNames = async (parts: Array<Part>): Promise<Map<string, string>> => {
  const ids = [
    ...new Set(parts.flatMap((part) => (part.machineProfileId ? [part.machineProfileId] : []))),
  ]
  const rows =
    ids.length > 0
      ? await MachineProfile.find({ where: { id: In(ids) }, select: { id: true, name: true } })
      : []
  return new Map(rows.map((row) => [row.id, row.name]))
}

/**
 * The name of the estimate profile each part is priced at, by part id: its own, else its revision's
 * (`revisionProfiles`, by revision id), as `partsPricing` reads it. A part at the built-in rates has
 * none. One query for the lot.
 */
const estimateProfileNames = async (
  workspaceId: string,
  parts: Array<Part>,
  revisionProfiles: ReadonlyMap<string, string | null>,
): Promise<Map<string, string>> => {
  const pricedAt = (part: Part) =>
    part.estimateProfileId ?? revisionProfiles.get(part.revisionId) ?? null
  const rows = await estimateProfiles.findMany(
    workspaceId,
    parts.flatMap((part) => pricedAt(part) ?? []),
  )
  return new Map(
    parts.flatMap((part) => {
      const row = rows.get(pricedAt(part) ?? '')
      return row ? [[part.id, row.name] as const] : []
    }),
  )
}

/** What a part's summary says of where it stands when nothing is known of it. */
const GONE: PartStanding = {
  stage: 'setup',
  state: { kind: 'gone' },
  plan: 'not-requested',
  estimate: 'not-requested',
}

/**
 * The shapes with no part of the assemblies of `parts` cut from a stock body: what a part cut from a
 * body never marked is sized by. None where no part is cut from a body.
 */
const partlessShapesOf = (
  parts: ReadonlyArray<Pick<Part, 'assemblyId' | 'machiningStock'>>,
): Promise<Array<Shaped>> =>
  partlessShapes([
    ...new Set(
      parts.filter((part) => bodyStockOf(part.machiningStock)).map((part) => part.assemblyId),
    ),
  ])

/**
 * The shapes of each assembly of `parts` with no part (never marked, or their part deleted) that
 * Toolpath made a part of (`enginePartId`), by index, by assembly id. A shape it made none of can't
 * be marked, so is no body to choose.
 */
const partlessShapeIndices = async (
  parts: ReadonlyArray<Pick<Part, 'assemblyId'>>,
): Promise<ReadonlyMap<string, ReadonlyArray<number>>> => {
  const assemblyIds = [...new Set(parts.map((part) => part.assemblyId))]
  const shapes =
    assemblyIds.length === 0
      ? []
      : await AssemblyShape.find({
          select: { assemblyId: true, shapeIndex: true },
          where: { assemblyId: In(assemblyIds), partId: IsNull(), enginePartId: Not(IsNull()) },
        })
  const indices = new Map<string, Array<number>>()
  for (const { assemblyId, shapeIndex } of shapes) {
    indices.set(assemblyId, [...(indices.get(assemblyId) ?? []), shapeIndex])
  }
  return indices
}

/**
 * An assembly's bodies not quoted: its shapes with no part that can be marked
 * (`partlessShapeIndices`), and its parts not marked — but for the stock of a part marked
 * (`BodyStock.shapeIndex`): that is the part's blank, not a body left off.
 */
const bodiesUnmarkedOf = (
  part: Pick<Part, 'assemblyId'>,
  revisionParts: ReadonlyArray<
    Pick<Part, 'assemblyId' | 'unmarked' | 'shapeIndex' | 'machiningStock'>
  >,
  partless: ReadonlyMap<string, ReadonlyArray<number>>,
): number => {
  const members = revisionParts.filter((other) => other.assemblyId === part.assemblyId)
  const blanks = new Set(
    members
      .filter(partMarked)
      .flatMap((other) => bodyStockOf(other.machiningStock)?.shapeIndex ?? []),
  )
  const left = (shapeIndex: number | null) => shapeIndex === null || !blanks.has(shapeIndex)
  return (
    (partless.get(part.assemblyId) ?? []).filter(left).length +
    members.filter((other) => !partMarked(other) && left(other.shapeIndex)).length
  )
}

const toPartSummary = (
  part: Part,
  standings: PartStandings,
  machines: Map<string, string>,
  profileNames: ReadonlyMap<string, string>,
  flagged: ReadonlySet<string>,
  dfm: ReadonlyMap<string, DfmSummary>,
  /** Every part of its revision: the one its stock body's size is read off among them. */
  revisionParts: ReadonlyArray<Part>,
  /** Its revision's shapes with no part (`partlessShapes`): a stock body's size where it has none. */
  partless: ReadonlyArray<Shaped>,
  /** Its revision's shapes with no part that can be marked, by assembly (`partlessShapeIndices`). */
  partlessIndices: ReadonlyMap<string, ReadonlyArray<number>>,
): PartSummary => ({
  id: part.id,
  resultsVersion: resultsVersionOf(part, standings.get(part.id) ?? GONE),
  ...(standings.get(part.id) ?? GONE),
  stockVersion: part.stockVersion,
  directionsPending: part.directionsJobId !== null,
  directionsAsked: part.directionsAsked ?? [],
  directionsVersion: part.directionsVersion,
  directionColors: readDirectionColors(part.directionColors),
  rowColors: readRowColors(part.rowColors),
  planned: hasPlanned(part),
  name: part.name,
  material: part.material,
  finish: part.finish,
  // Null when the part has none, or the one it had was deleted; the row simply omits it.
  machineProfileName: part.machineProfileId ? (machines.get(part.machineProfileId) ?? null) : null,
  estimateProfileName: profileNames.get(part.id) ?? null,
  materialId: part.materialId ?? null,
  machineProfileId: part.machineProfileId ?? null,
  toolCrib: part.toolCrib,
  size: formatSize(part),
  sizeMm: rawSize(part),
  noQuote: part.assembly.noQuote,
  assemblyId: part.assemblyId,
  assemblyName: part.assembly.name,
  assemblyQuantity: part.assembly.quantity,
  assemblyDefaults: {
    machineProfileId: part.assembly.machineProfileId,
    toolCrib: part.assembly.toolCrib,
    workholding: part.assembly.workholding,
  },
  shapeCount: part.shapeCount,
  stockBodiesTaken: part.stockBodiesTaken,
  stockSizePending: stockSizePending(part, [...revisionParts, ...partless]) !== null,
  stockShapePartId: stockShapeOf(part, revisionParts)?.id ?? null,
  stockBodyIndex: stockBodyIndexOf(part.machiningStock),
  countOverride: part.countOverride,
  unmarked: part.unmarked,
  assemblyBodiesUnmarked: bodiesUnmarkedOf(part, revisionParts, partlessIndices),
  count: countPerAssembly(part),
  flagged: flagged.has(part.id),
  dfm: dfm.get(part.id) ?? null,
  enginePartId: part.enginePartId,
  analysisJobId: part.analysisJobId,
  sourceFilename: part.sourceFilename,
})

const toCustomerSummary = (customer: Customer): CustomerSummary => ({
  id: customer.id,
  firstName: customer.firstName,
  lastName: customer.lastName,
  companyName: customer.companyName,
  // Derived on the way out rather than stored, so the three fields stay the only truth and the
  // label can never disagree with them.
  name: displayName(customer),
  contact: contactName(customer),
  email: customer.email,
  phone: customer.phone,
  address: customer.address,
})

export const toRevisionSummary = (
  revision: QuoteRevision,
  ordered: ReadonlySet<string>,
): RevisionSummary => ({
  id: revision.id,
  number: revision.number,
  locked: revision.lockedAt !== null || ordered.has(revision.id),
  createdAt: revision.createdAt.toISOString(),
})

export interface QuoteListPage {
  quotes: Array<QuoteSummary>
  total: number
  page: number
  pageCount: number
  pageSize: number
}

/** Empty or null is no filter. */
export interface QuoteListFilters {
  search: string
  /** Quotes carrying any of these tags. */
  tagIds: Array<string>
  status: ListStatus | null
  customerId: string | null
  /** Inclusive; `createdTo` is exclusive. */
  createdFrom: Date | null
  createdTo: Date | null
}

const OPEN_REVISION = `SELECT 1 FROM quote_revisions rev WHERE rev."quoteId" = quote.id AND rev."lockedAt" IS NULL`

/**
 * `quoteStatus` reads Sent, Won and Lost off the open revision's stamps alone, as taking a sign-off
 * back clears them (`unsendRevision`). Not sent is everything else, a quote with no open revision too.
 */
const STATUS_CONDITIONS: Record<ListStatus, string> = {
  'not-sent': `NOT EXISTS (${OPEN_REVISION} AND (rev."sentAt" IS NOT NULL OR rev.outcome IS NOT NULL))`,
  sent: `EXISTS (${OPEN_REVISION} AND rev."sentAt" IS NOT NULL AND rev.outcome IS NULL)`,
  won: `EXISTS (${OPEN_REVISION} AND rev.outcome = 'won')`,
  lost: `EXISTS (${OPEN_REVISION} AND rev.outcome = 'lost')`,
}

/**
 * One page of a workspace's quotes, newest first, optionally narrowed by a search and filters.
 *
 * A row shows the open revision — the one still being worked on — because that is the state of
 * the quote now. Superseded revisions are history and are reached by opening the quote.
 *
 * Search covers the two things a row is recognized by, the customer and the reference, because
 * those are what a person has in hand when they come looking. It is applied in SQL: the page only
 * ever holds one page of an unbounded list, so filtering it here would search the wrong set. The
 * filters are applied there too, for the same reason, so `total` counts what they match.
 *
 * Revisions and parts for the whole page are fetched in one query each and grouped in memory
 * rather than a query per row. Every part is sent, not a first few: a row totals its parts' time
 * and cost, so a quote missing any would add up to the wrong sum.
 */
export const listQuotes = async (
  workspaceId: string,
  page: number,
  { search, tagIds, status, customerId, createdFrom, createdTo }: QuoteListFilters,
): Promise<QuoteListPage> => {
  await getDb()
  const query = Quote.createQueryBuilder('quote')
    .innerJoinAndSelect('quote.customer', 'customer')
    .where('quote.workspaceId = :workspaceId', { workspaceId })
    .orderBy('quote.createdAt', 'DESC')
    .skip((page - 1) * PAGE_SIZE)
    .take(PAGE_SIZE)
  if (search) {
    query.andWhere(
      `(customer."companyName" ILIKE :search OR customer."firstName" ILIKE :search
        OR customer."lastName" ILIKE :search OR customer.email ILIKE :search
        OR quote.reference ILIKE :search)`,
      { search: containsPattern(search) },
    )
  }
  if (tagIds.length > 0) {
    query.andWhere(
      `EXISTS (SELECT 1 FROM quote_tags qt INNER JOIN tags t ON t.id = qt."tagId"
        WHERE qt."quoteId" = quote.id AND t."workspaceId" = :workspaceId AND qt."tagId" IN (:...tagIds))`,
      { tagIds },
    )
  }
  if (status) {
    query.andWhere(STATUS_CONDITIONS[status])
  }
  if (customerId) {
    query.andWhere('quote.customerId = :customerId', { customerId })
  }
  if (createdFrom) {
    query.andWhere('quote.createdAt >= :createdFrom', { createdFrom })
  }
  if (createdTo) {
    query.andWhere('quote.createdAt < :createdTo', { createdTo })
  }
  const [quotes, total] = await query.getManyAndCount()

  const open =
    quotes.length === 0
      ? []
      : await QuoteRevision.createQueryBuilder('revision')
          .where('revision.quoteId IN (:...quoteIds)', { quoteIds: quotes.map((q) => q.id) })
          .andWhere('revision.lockedAt IS NULL')
          .getMany()
  const openByQuote = new Map(open.map((revision) => [revision.quoteId, revision]))
  const tags = await tagsForQuotes(quotes.map((quote) => quote.id))

  const parts = await partsForRevisions(open.map((revision) => revision.id))
  const progress = await partStandingsFor(parts)
  const flagged = await flaggedParts(parts.map((part) => part.id))
  const dfm = await dfmSummaries(workspaceId, parts)
  const partless = await partlessShapesOf(parts)
  const partlessIndices = await partlessShapeIndices(parts)
  const machines = await machineNames(parts)
  const profileNames = await estimateProfileNames(
    workspaceId,
    parts,
    new Map(open.map((revision) => [revision.id, revision.estimateProfileId])),
  )
  const byRevision = new Map<string, Array<Part>>()
  for (const part of parts) {
    const group = byRevision.get(part.revisionId)
    if (group) {
      group.push(part)
    } else {
      byRevision.set(part.revisionId, [part])
    }
  }

  return {
    quotes: quotes.map((quote) => {
      const revision = openByQuote.get(quote.id)
      const quoteParts = revision ? (byRevision.get(revision.id) ?? []) : []
      return {
        id: quote.id,
        reference: quote.reference,
        customer: toCustomerSummary(quote.customer),
        status: statusOf(revision, quoteParts, progress),
        revisionId: revision?.id ?? null,
        // Its parts marked: a body not marked is no part of the quote.
        partCount: quoteParts.filter(partMarked).length,
        parts: quoteParts.map((part) =>
          toPartSummary(
            part,
            progress,
            machines,
            profileNames,
            flagged,
            dfm,
            quoteParts,
            partless,
            partlessIndices,
          ),
        ),
        createdAt: quote.createdAt.toISOString(),
        dueAt: quote.dueAt?.toISOString() ?? null,
        expiresAt: quote.expiresAt?.toISOString() ?? null,
        tags: tags.get(quote.id) ?? [],
      }
    }),
    total,
    page,
    pageCount: pageCountFor(total),
    pageSize: PAGE_SIZE,
  }
}

/**
 * One quote and one of its revisions, or null when the quote is not this workspace's.
 *
 * The workspace is part of the lookup rather than checked afterwards, so a quote id belonging to
 * another organization is indistinguishable from one that does not exist.
 *
 * `revisionNumber` selects which revision to show and defaults to the open one — opening a quote
 * lands on the version being worked on. An unknown number falls back to the same place rather
 * than erroring, so a stale link from before a revision was deleted still opens the quote.
 *
 * Every part of the revision, always: the detail page's search box narrows its list in the
 * browser (`visibleParts`), where an assembly a search matches one part of is still shown whole.
 */
export const getQuote = async (
  workspaceId: string,
  quoteId: string,
  revisionNumber: number | null = null,
  /**
   * Only used to measure parts nothing has measured yet; reading a quote itself needs no key.
   *
   * This is the one place that sees *every* part of a quote at once, which makes it the place that
   * can notice one with no size. Every other chance to measure a part is tied to somebody looking
   * at that part in particular — and a part whose measurement was refused while it was being
   * planned is exactly the part nobody is looking at, so it would keep no size for good.
   */
  apiKey?: string,
): Promise<QuoteDetail | null> => {
  const db = await getDb()
  const quote = await Quote.findOne({
    where: { id: quoteId, workspaceId },
    relations: { customer: true },
  })
  if (!quote) {
    return null
  }
  // The sender lives on the workspace, so the document reads it from there rather than off the
  // quote.
  const workspace = await Workspace.findOne({ where: { id: workspaceId } })
  const tags = await tagsForQuotes([quote.id])
  const revisions = await QuoteRevision.find({
    where: { quoteId },
    order: { number: 'ASC' },
  })
  if (revisions.length === 0) {
    return null
  }
  const selected =
    (revisionNumber === null
      ? undefined
      : revisions.find((revision) => revision.number === revisionNumber)) ??
    revisions.find((revision) => revision.lockedAt === null) ??
    revisions[revisions.length - 1]!

  const parts = await partsForRevisions([selected.id])
  const progress = await partStandingsFor(parts)
  const flagged = await flaggedParts(parts.map((part) => part.id))
  const dfm = await dfmSummaries(workspaceId, parts)
  const partless = await partlessShapesOf(parts)
  const partlessIndices = await partlessShapeIndices(parts)
  /*
    Measure anything that still has no size. Queued and rate-limited per part, so a quote of twenty
    unmeasured parts is twenty background reads spread over the next couple of minutes rather than
    twenty before this one answers.
  */
  if (apiKey) {
    for (const part of parts) {
      captureDimensions(part, apiKey)
    }
  }
  const machines = await machineNames(parts)
  const profileNames = await estimateProfileNames(
    workspaceId,
    parts,
    new Map([[selected.id, selected.estimateProfileId]]),
  )
  // Paid for, or ordered by a purchase order the shop confirmed: closed to editing either way.
  const orderedRevisions = await orderedRevisionIds(
    db.manager,
    revisions.map((revision) => revision.id),
  )
  const paid = await QuotePayment.findOne({
    where: { revisionId: selected.id, paidAt: Not(IsNull()) },
  })
  // The rates it is priced at, and so the email template it is sent with.
  const estimate = selected.estimateProfileId
    ? await EstimateProfile.findOne({
        where: { id: selected.estimateProfileId, workspaceId },
        select: { id: true, name: true, templateId: true },
      })
    : null
  return {
    id: quote.id,
    reference: quote.reference,
    customer: toCustomerSummary(quote.customer),
    fromName: workspace?.fromName ?? null,
    fromAddress: workspace?.fromAddress ?? null,
    customerNote: selected.customerNote,
    pricing: selected.pricing,
    lineItems: selected.lineItems,
    jobDefaultsVersion: selected.appliedJobLineItems?.version ?? 0,
    leadTime: toLeadTime(selected.leadTime),
    status: statusOf(selected, parts, progress),
    revisionId: selected.id,
    partCount: parts.filter(partMarked).length,
    parts: parts.map((part) =>
      toPartSummary(
        part,
        progress,
        machines,
        profileNames,
        flagged,
        dfm,
        parts,
        partless,
        partlessIndices,
      ),
    ),
    createdAt: quote.createdAt.toISOString(),
    dueAt: quote.dueAt?.toISOString() ?? null,
    expiresAt: quote.expiresAt?.toISOString() ?? null,
    tags: tags.get(quote.id) ?? [],
    revisions: revisions.map((revision) => toRevisionSummary(revision, orderedRevisions)),
    revision: toRevisionSummary(selected, orderedRevisions),
    sentAt: selected.sentAt?.toISOString() ?? null,
    paymentsEnabled: paymentsEnabled(),
    paymentsReady: workspace ? await businessReady(workspace.id) : false,
    payBy: payByOf(selected.payBy),
    payToken: selected.payToken,
    payment: paid ? toPaymentSummary(paid) : null,
    purchaseOrder: await purchaseOrderFor(selected.id),
    estimateProfile: estimate ? { id: estimate.id, name: estimate.name } : null,
    partsOnOtherProfile: parts.filter(
      (part) =>
        partMarked(part) &&
        part.estimateProfileId !== null &&
        part.estimateProfileId !== selected.estimateProfileId,
    ).length,
    templateId: estimate?.templateId ?? null,
  }
}

/** Whether a workspace can take money right now (`businessReady`). */
export const workspaceTakesPayment = (workspaceId: string): Promise<boolean> =>
  businessReady(workspaceId)
