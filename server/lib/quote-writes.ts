import { isDeepStrictEqual } from 'node:util'
import { In, IsNull, Not, type EntityManager } from 'typeorm'
import type { PayBy } from '../../src/quotes/pay-by'
import {
  assemblyMade,
  countPerAssembly,
  defaultExpiry,
  holdingOf,
  initialPipeline,
  isCurrent,
  noPartMarked,
  partMade,
  type PartCount,
} from '@toolpath/quoting'
import type { StockOption, ToolCrib } from '@toolpath/quoting/inputs'
import { toLeadTime, type LeadTime } from '../../src/quotes/lead-time'
import {
  isProfileLineKey,
  jobChargesFromProfile,
  profileLineKey,
  PROFILE_LINE_PREFIX,
  type ProfileLineItem,
} from '../../src/estimate/profile-line-items'
import { toQuoteLineItems } from '../../src/quotes/quote-line-items'
import { getDb } from '../data/db'
import { Customer } from '../data/entities/customer'
import { EstimateProfile } from '../data/entities/estimate-profile'
import { Workspace } from '../data/entities/workspace'
import { Assembly } from '../data/entities/assembly'
import { AssemblyShape } from '../data/entities/assembly-shape'
import { Part } from '../data/entities/part'
import { PartEstimate } from '../data/entities/part-estimate'
import { PartPlanDraft } from '../data/entities/part-plan-draft'
import { Quote } from '../data/entities/quote'
import { QuoteRevision } from '../data/entities/quote-revision'
import { QuoteFilePart } from '../data/entities/quote-file-part'
import { purgePartArtifacts } from './part-artifacts'
import { partStatesFor } from './part-pipeline'
import {
  holdRevision,
  isRevisionOrdered,
  orderedRevisionIds,
  unsendRevision,
} from './revision-holds'
import { partFingerprint } from './plan-hash'
import { eachPartDefaults, refreshJobCharges } from './profile-line-items'
import { stockBodyParts, stockSizeRefusal, type StockSizeRefusal } from './stock-body-size'
import { purgeQuoteStorage } from './purchase-orders'

export interface CustomerFields {
  firstName: string | null
  lastName: string | null
  companyName: string | null
  email: string | null
  phone: string | null
  address: string | null
}

/**
 * Every customer this workspace has, by company then surname — what the quote form's picker lists.
 */
export const listCustomers = async (workspaceId: string): Promise<Array<Customer>> => {
  await getDb()
  return Customer.find({
    where: { workspaceId },
    order: { companyName: 'ASC', lastName: 'ASC', firstName: 'ASC' },
  })
}

export const createCustomer = async (
  workspaceId: string,
  fields: CustomerFields,
): Promise<Customer> => {
  await getDb()
  return Customer.create({ workspaceId, ...fields }).save()
}

/** Save a customer, scoped to the workspace so an id alone cannot reach somebody else's. */
export const updateCustomer = async (
  workspaceId: string,
  customerId: string,
  fields: CustomerFields,
): Promise<boolean> => {
  await getDb()
  const result = await Customer.update({ id: customerId, workspaceId }, fields)
  return (result.affected ?? 0) > 0
}

/**
 * Why a customer could not be deleted.
 *
 * `in_use` rather than a cascade: the schema's `RESTRICT` says a customer with quotes cannot be
 * deleted out from under them, and a quote addressed to nobody is worse than a customer list with
 * a name in it somebody has finished with. Counted here rather than caught from the constraint, so
 * the answer can say how many quotes are in the way.
 */
export type CustomerDeletion = 'deleted' | 'not_found' | 'in_use'

/** Remove a customer, unless one of this workspace's quotes is addressed to them. */
export const deleteCustomer = async (
  workspaceId: string,
  customerId: string,
): Promise<{ outcome: CustomerDeletion; quoteCount: number }> => {
  const db = await getDb()
  return db.transaction(async (manager) => {
    const customer = await manager.findOne(Customer, { where: { id: customerId, workspaceId } })
    if (!customer) {
      return { outcome: 'not_found' as const, quoteCount: 0 }
    }
    const quoteCount = await manager.count(Quote, { where: { customerId, workspaceId } })
    if (quoteCount > 0) {
      return { outcome: 'in_use' as const, quoteCount }
    }
    await manager.delete(Customer, { id: customerId, workspaceId })
    return { outcome: 'deleted' as const, quoteCount: 0 }
  })
}

export interface NewQuote {
  /** An existing customer, or the details to create one. Exactly one of the two. */
  customerId?: string
  customer?: CustomerFields
  /** The shop's own number for it. Null when they have not given it one. */
  reference?: string | null
  dueAt?: Date | null
  /**
   * The estimate profile it is priced at, checked against the workspace by the route; else the
   * workspace's first.
   */
  estimateProfileId?: string | null
  /** The first revision's note to the customer. */
  customerNote?: string | null
}

/** Whether Postgres refused a write for a unique index, which is how a clashing reference arrives. */
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505'

/**
 * Open a quote, with its first revision.
 *
 * The quote and revision 1 are written together: a quote with no revision has nowhere to put a
 * part and no status to report, so it must never be a state anything can observe. A new customer
 * is created in the same transaction, so a failure here does not leave a customer nobody asked for
 * behind.
 *
 * The reference is whatever the shop typed, or nothing. Nothing is generated: a number this app
 * invented would look like the shop's own and mean nothing to them. One this workspace already uses
 * is `duplicate_reference`, caught outside the transaction, which Postgres has aborted: the
 * customer made alongside goes with it.
 */
export const createQuote = async (
  workspaceId: string,
  input: NewQuote,
  manager?: EntityManager,
): Promise<Quote | 'no_customer' | 'duplicate_reference' | 'unknown_estimate_profile'> => {
  const db = await getDb()
  const created = (manager ?? db).transaction(async (manager) => {
    const estimate = await manager.findOne(EstimateProfile, {
      where: { workspaceId, ...(input.estimateProfileId ? { id: input.estimateProfileId } : {}) },
      order: { createdAt: 'ASC' },
      select: { id: true, defaultLineItems: true },
    })
    if (!estimate && input.estimateProfileId) {
      return 'unknown_estimate_profile' as const
    }

    let customerId = input.customerId
    if (customerId) {
      // Scoped, so a customer id from another workspace cannot be attached to this workspace's
      // quote.
      const existing = await manager.findOne(Customer, { where: { id: customerId, workspaceId } })
      if (!existing) {
        return 'no_customer'
      }
    } else if (input.customer) {
      const created = await manager.save(
        manager.create(Customer, { workspaceId, ...input.customer }),
      )
      customerId = created.id
    } else {
      return 'no_customer'
    }

    const quote = await manager.save(
      manager.create(Quote, {
        workspaceId,
        customerId,
        reference: input.reference ?? null,
        dueAt: input.dueAt ?? null,
        // An offer stands for a week unless the shop changes it.
        expiresAt: defaultExpiry(),
      }),
    )
    const charges = jobChargesFromProfile(estimate?.defaultLineItems ?? [])
    await manager.save(
      manager.create(QuoteRevision, {
        quoteId: quote.id,
        number: 1,
        estimateProfileId: estimate?.id ?? null,
        lineItems: charges,
        appliedJobLineItems: { version: 0, items: charges },
        leadTime: await defaultLeadTime(manager, workspaceId),
        customerNote: input.customerNote ?? null,
      }),
    )
    return quote
  })
  return created.catch((error: unknown) => {
    if (isUniqueViolation(error)) {
      return 'duplicate_reference' as const
    }
    throw error
  })
}

/**
 * The shop's default lead time — where a quote's starts, and what a revision with none of its own
 * takes up. The quote may change its own afterwards.
 */
const defaultLeadTime = async (
  manager: EntityManager,
  workspaceId: string,
): Promise<LeadTime | null> =>
  toLeadTime(
    (await manager.findOne(Workspace, { where: { id: workspaceId }, select: { leadTime: true } }))
      ?.leadTime,
  )

/**
 * The revision a write goes to: this workspace's quote's open one.
 *
 * Every mutation resolves it through the quote and the workspace, so no write can reach a revision
 * by id alone, and every one of them is refused on a locked revision by there simply not being one
 * to return — the schema permits at most one open revision per quote.
 */
const openRevision = async (
  manager: EntityManager,
  workspaceId: string,
  quoteId: string,
): Promise<QuoteRevision | null> =>
  manager
    .createQueryBuilder(QuoteRevision, 'revision')
    .innerJoin('revision.quote', 'quote')
    .where('revision.quoteId = :quoteId', { quoteId })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .andWhere('revision.lockedAt IS NULL')
    .getOne()

/**
 * The open revision, if it can still be changed: not ordered.
 */
const editableRevision = async (
  manager: EntityManager,
  workspaceId: string,
  quoteId: string,
): Promise<QuoteRevision | 'not_found' | 'ordered'> => {
  const revision = await openRevision(manager, workspaceId, quoteId)
  if (!revision) {
    return 'not_found'
  }
  return (await isRevisionOrdered(manager, revision.id)) ? 'ordered' : revision
}

/** Whether this workspace's quote has an open revision that can still be changed, or why not. */
export const quoteEditable = async (
  workspaceId: string,
  quoteId: string,
): Promise<true | 'not_found' | 'ordered'> => {
  const db = await getDb()
  const revision = await editableRevision(db.manager, workspaceId, quoteId)
  return typeof revision === 'string' ? revision : true
}

/**
 * How a write aimed at one revision came back.
 *
 * `superseded` is its own answer rather than a 404 because it is a different situation and calls
 * for a different sentence: the quote is there and the caller is entitled to it, but the version
 * they were looking at is no longer the one being worked on. `ordered` is the open revision, closed
 * because the customer has paid for it or the shop confirmed their purchase order.
 */
export type RevisionWrite = 'saved' | 'not_found' | 'superseded' | 'ordered'

/**
 * The revision a write is allowed to land on, or why it is not.
 *
 * A write names its quote, and a quote's editable revision is whichever one is open — so a page
 * left open on revision 2 while revision 3 was created elsewhere would have its edits land on 3,
 * a version the person typing has never seen. Sending the revision the browser believes it is
 * editing turns that from a silent write into a refusal it can report.
 *
 * The check is skipped when no revision is named, so a caller that does not know which one it
 * means still writes to the open one, as every caller did before.
 */
const writableRevision = async (
  manager: EntityManager,
  workspaceId: string,
  quoteId: string,
  revisionId: string | null,
): Promise<QuoteRevision | 'not_found' | 'superseded' | 'ordered'> => {
  const revision = await editableRevision(manager, workspaceId, quoteId)
  if (typeof revision === 'string') {
    return revision
  }
  return revisionId === null || revision.id === revisionId ? revision : 'superseded'
}

/** Hold the same revision as the estimate and payment writes before changing charges. */
const writableRevisionForUpdate = async (
  manager: EntityManager,
  workspaceId: string,
  quoteId: string,
  revisionId: string | null,
): Promise<QuoteRevision | 'not_found' | 'superseded' | 'ordered'> => {
  const revision = await writableRevision(manager, workspaceId, quoteId, revisionId)
  if (typeof revision === 'string') {
    return revision
  }
  const held = await holdRevision(manager, revision.id)
  if (held !== 'open') {
    return held === 'ordered' ? 'ordered' : 'superseded'
  }
  return manager.findOneByOrFail(QuoteRevision, { id: revision.id })
}

export interface NewPart {
  name: string
  material?: string | null
  finish?: string | null
  length?: number | null
  width?: number | null
  height?: number | null
  /** What to quote this part with. Chosen in the upload modal. */
  materialId?: string | null
  machineProfileId?: string | null
  toolCrib?: ToolCrib
  stockProfileId?: string | null
  machiningStock?: StockOption | null
  /** None is every set. */
  dfmRuleSetIds?: Array<string>
  /** Its own estimate profile; none follows its quote's. */
  estimateProfileId?: string | null
  /** The process its inputs were started from: provenance only, never read to plan it. */
  processId?: string | null
  enginePartId?: string | null
  analysisJobId?: string | null
  planJobId?: string | null
  planId?: string | null
  /** The file the part was uploaded as, and the job reading it for its bodies: it starts `inspecting`. */
  engineFileId?: string | null
  inspectJobId?: string | null
  sourceFilename?: string | null
  /** Its assembly's quantity; by default 1. */
  assemblyQuantity?: number
}

const toNumeric = (value: number | null | undefined): string | null =>
  value === null || value === undefined ? null : value.toFixed(3)

/**
 * Add a part to a quote's open revision, at the end of its list. Returns null when the quote is
 * not this workspace’s or its open revision has been ordered.
 *
 * The new part's `position` is one past the current highest rather than the part count, so
 * deleting a part in the middle does not hand the next one a position already in use.
 */
export const addPart = async (
  workspaceId: string,
  quoteId: string,
  input: NewPart,
  manager?: EntityManager,
): Promise<Part | null> => {
  const db = await getDb()
  return (manager ?? db).transaction(async (manager) => {
    const revision = await editableRevision(manager, workspaceId, quoteId)
    if (typeof revision === 'string') {
      return null
    }
    // Held, as every other write to a revision's parts is: a revise or a payment that commits
    // between the read above and the insert below must not find this part on a revision it has
    // already closed.
    if ((await holdRevision(manager, revision.id)) !== 'open') {
      return null
    }
    const [highest] = await manager
      .createQueryBuilder(Part, 'part')
      .select('MAX(part.position)', 'position')
      .where('part.revisionId = :revisionId', { revisionId: revision.id })
      .getRawMany<{ position: number | null }>()
    const position = (highest?.position ?? -1) + 1
    // Every upload is an assembly: of one part, until its file is read and its shapes made. The
    // file's machine and crib are the defaults its setups start with.
    const assembly = await manager.save(
      manager.create(Assembly, {
        revisionId: revision.id,
        name: input.name,
        sourceFilename: input.sourceFilename ?? null,
        engineFileId: input.engineFileId ?? null,
        quantity: input.assemblyQuantity ?? 1,
        machineProfileId: input.machineProfileId ?? null,
        toolCrib: input.toolCrib ?? [],
        position,
      }),
    )
    const part = await manager.save(
      manager.create(Part, {
        revisionId: revision.id,
        assemblyId: assembly.id,
        name: input.name,
        material: input.material ?? null,
        finish: input.finish ?? null,
        length: toNumeric(input.length),
        width: toNumeric(input.width),
        height: toNumeric(input.height),
        materialId: input.materialId ?? null,
        machineProfileId: input.machineProfileId ?? null,
        toolCrib: input.toolCrib ?? [],
        stockProfileId: input.stockProfileId ?? null,
        machiningStock: input.machiningStock ?? null,
        dfmRuleSetIds: input.dfmRuleSetIds ?? [],
        estimateProfileId: input.estimateProfileId ?? null,
        processId: input.processId ?? null,
        enginePartId: input.enginePartId ?? null,
        analysisJobId: input.analysisJobId ?? null,
        planJobId: input.planJobId ?? null,
        planId: input.planId ?? null,
        engineFileId: input.engineFileId ?? null,
        // The plan queued with the upload was asked for from these inputs, and nothing stated.
        runFingerprint: input.planJobId
          ? partFingerprint(
              {
                machiningStock: input.machiningStock ?? null,
                materialId: input.materialId ?? null,
                machineProfileId: input.machineProfileId ?? null,
                toolCrib: input.toolCrib ?? [],
              },
              null,
            )
          : null,
        ...initialPipeline(input.analysisJobId ?? null, input.inspectJobId ?? null),
        pipelineMoves: 1,
        sourceFilename: input.sourceFilename ?? null,
        position,
      }),
    )

    /*
      Adding a part unsends the revision.

      `sentAt` is a claim about a particular set of parts: that this went to the customer. A part
      added afterwards makes it untrue — the quote is a different quote now, and nobody has seen
      this one. Left alone, the dashboard would go on calling it Sent while carrying a part the
      customer has never been shown a price for.

      Cleared in the same transaction as the insert, so there is no moment where the new part
      exists under the old claim. What the customer already received is not lost: it is the
      revision they were sent, which is preserved by revising rather than by this stamp.
    */
    if (revision.sentAt !== null || revision.outcome !== null) {
      await unsendRevision(manager, revision.id)
    }
    return part
  })
}

export interface QuoteDocumentFields {
  customerNote: string | null
}

/**
 * Save what the quote document says beyond its line items: the note to the customer.
 *
 * The sender is no longer here. It is the business's own name and address, edited in the business
 * dialog and printed on every quote — one letterhead, kept in one place — so the document reads it
 * and does not write it.
 */
export const updateQuoteDocument = async (
  workspaceId: string,
  quoteId: string,
  fields: QuoteDocumentFields,
  revisionId: string | null = null,
): Promise<RevisionWrite> => {
  const db = await getDb()
  const revision = await writableRevision(db.manager, workspaceId, quoteId, revisionId)
  if (typeof revision === 'string') {
    return revision
  }
  revision.customerNote = fields.customerNote
  await revision.save()
  return 'saved'
}

/**
 * Set how the customer may order from the open revision's link. The choice has been checked by the
 * route to leave a way to order. Changes no price, so it keeps the approval and never unsends.
 */
export const updateQuotePayBy = async (
  workspaceId: string,
  quoteId: string,
  payBy: PayBy,
  revisionId: string | null = null,
): Promise<RevisionWrite> => {
  const db = await getDb()
  const revision = await writableRevision(db.manager, workspaceId, quoteId, revisionId)
  if (typeof revision === 'string') {
    return revision
  }
  revision.payBy = payBy
  await revision.save()
  return 'saved'
}

/**
 * Apply the selected profile to the quote and its inheriting estimates. In-context edits to its
 * default rows are saved with the application; a sent quote keeps its applied charges.
 */
export const updateQuoteEstimateProfile = async (
  workspaceId: string,
  quoteId: string,
  estimateProfileId: string,
  revisionId: string | null = null,
  profileItems?: Array<ProfileLineItem>,
): Promise<RevisionWrite | 'sent_default_line_items' | 'unknown_estimate_profile'> => {
  const db = await getDb()
  return db.transaction(async (manager) => {
    const revision = await writableRevisionForUpdate(manager, workspaceId, quoteId, revisionId)
    if (typeof revision === 'string') {
      return revision
    }
    const switching = revision.estimateProfileId !== estimateProfileId
    if (!switching && profileItems === undefined) {
      return 'saved'
    }
    const profile = await manager.findOneBy(EstimateProfile, { workspaceId, id: estimateProfileId })
    if (!profile) {
      return 'unknown_estimate_profile'
    }
    const items = profileItems ?? profile.defaultLineItems
    const currentCharges = toQuoteLineItems(revision.lineItems)
    const previousJobDefaults =
      revision.appliedJobLineItems?.items ??
      currentCharges.filter((item) => isProfileLineKey(item.id))
    const nextJobDefaults = jobChargesFromProfile(items)
    const nextCharges = switching
      ? [...nextJobDefaults, ...currentCharges.filter((item) => !isProfileLineKey(item.id))]
      : refreshJobCharges(currentCharges, previousJobDefaults, nextJobDefaults)
    const chargesChanged = !isDeepStrictEqual(currentCharges, nextCharges)
    const jobDefaultsChanged = !isDeepStrictEqual(previousJobDefaults, nextJobDefaults)
    const defaults = eachPartDefaults({ defaultLineItems: items })
    const inherited = await manager.find(PartEstimate, {
      select: { partId: true, defaultLineItems: true },
      where: {
        baseline: Not(IsNull()),
        part: { revisionId: revision.id, estimateProfileId: IsNull() },
      },
    })
    const changed = inherited
      .filter((estimate) => !isDeepStrictEqual(estimate.defaultLineItems, defaults))
      .map((estimate) => estimate.partId)
    if (revision.sentAt && (chargesChanged || changed.length > 0)) {
      return 'sent_default_line_items'
    }
    if (changed.length > 0) {
      await manager
        .createQueryBuilder()
        .update(PartEstimate)
        .set({
          defaultLineItems: defaults,
          patches: () => `CASE WHEN jsonb_typeof("patches") = 'object' THEN
            "patches" - ARRAY(
              SELECT key FROM jsonb_object_keys("patches") AS keys(key)
              WHERE key LIKE :profileKeyPattern AND NOT (key = ANY(CAST(:activeKeys AS text[])))
            ) ELSE "patches" END`,
        })
        .where({ partId: In(changed) })
        .setParameters({
          profileKeyPattern: `${PROFILE_LINE_PREFIX}%`,
          activeKeys: defaults.map((item) => profileLineKey(item.id)),
        })
        .execute()
    }
    if (profileItems !== undefined) {
      await manager.update(
        EstimateProfile,
        { workspaceId, id: estimateProfileId },
        { defaultLineItems: profileItems },
      )
    }
    if (switching || jobDefaultsChanged || chargesChanged) {
      revision.appliedJobLineItems = {
        version: (revision.appliedJobLineItems?.version ?? 0) + 1,
        items: nextJobDefaults,
      }
    }
    revision.estimateProfileId = estimateProfileId
    if (chargesChanged) {
      revision.lineItems = nextCharges
    }
    await manager.save(revision)
    return 'saved'
  })
}

/**
 * Set the charges a quote carries beyond its parts — shipping, fees, a one-off tooling charge.
 *
 * The whole list, rewritten: it is short, it is edited as a whole on screen, and replacing it
 * means an added and a deleted row are the same write rather than two endpoints that could
 * disagree about what is on the quote. Refused on a locked revision like every other estimate
 * write, because a superseded revision is the record of what was offered.
 */
export const updateQuoteLineItems = async (
  workspaceId: string,
  quoteId: string,
  lineItems: Array<unknown>,
  revisionId: string | null = null,
  estimateProfileId?: string | null,
  jobDefaultsVersion?: number,
): Promise<RevisionWrite | 'profile_changed'> => {
  const db = await getDb()
  return db.transaction(async (manager) => {
    const revision = await writableRevisionForUpdate(manager, workspaceId, quoteId, revisionId)
    if (typeof revision === 'string') {
      return revision
    }
    if (
      (estimateProfileId !== undefined && estimateProfileId !== revision.estimateProfileId) ||
      (jobDefaultsVersion !== undefined &&
        jobDefaultsVersion !== (revision.appliedJobLineItems?.version ?? 0))
    ) {
      return 'profile_changed'
    }
    revision.lineItems = lineItems
    await manager.save(revision)
    return 'saved'
  })
}

/**
 * Address a quote to a different customer.
 *
 * The customer must be this workspace's, or the quote could be pointed at a row belonging to
 * somebody else. Answers `not_found` for either the quote or the customer being wrong, which are
 * the same answer from outside: an id that names nothing you are entitled to.
 */
export const setQuoteCustomer = async (
  workspaceId: string,
  quoteId: string,
  customerId: string,
): Promise<boolean> => {
  await getDb()
  const customer = await Customer.findOne({ where: { id: customerId, workspaceId } })
  if (!customer) {
    return false
  }
  const result = await Quote.update({ id: quoteId, workspaceId }, { customerId })
  return (result.affected ?? 0) > 0
}

/**
 * Set or clear a quote's reference — the number the shop knows it by.
 *
 * Unique per workspace, so a shop cannot end up with two quotes it would both call `XYZ-1234`. A
 * clash comes back as `duplicate` rather than as a constraint error: it is a fixable mistake about
 * a value somebody typed, and the field can say so where they typed it.
 *
 * Blank clears it, which leaves the quote unnumbered — a real state, since shops number their
 * work in ways this app has no business inventing.
 */
export const setQuoteReference = async (
  workspaceId: string,
  quoteId: string,
  reference: string | null,
): Promise<'saved' | 'duplicate' | 'not_found'> => {
  await getDb()
  try {
    const result = await Quote.update({ id: quoteId, workspaceId }, { reference })
    return (result.affected ?? 0) > 0 ? 'saved' : 'not_found'
  } catch (error) {
    if (isUniqueViolation(error)) {
      return 'duplicate'
    }
    throw error
  }
}

/**
 * Set or clear the day a quote's offer runs out.
 *
 * On the quote, beside the due date, and not refused on a locked or ordered revision: the shop
 * extending an offer, or ending one, is not a change to what was quoted. A paid quote or one with a
 * purchase order has been taken up, and its expiry no longer decides anything.
 */
export const setQuoteExpiry = async (
  workspaceId: string,
  quoteId: string,
  expiresAt: Date | null,
): Promise<boolean> => {
  await getDb()
  const result = await Quote.update({ id: quoteId, workspaceId }, { expiresAt })
  return (result.affected ?? 0) > 0
}

/**
 * Set or clear a quote's due date.
 *
 * On the quote rather than the revision: when a job is wanted is a fact about the job, and
 * revising the price does not move the date the customer needs it by.
 *
 * Not refused on a locked revision, for the same reason. Locking protects what was *quoted*;
 * the due date is not part of that offer, and a shop told a new date should be able to record it
 * without raising a revision to say so.
 */
export const setQuoteDueDate = async (
  workspaceId: string,
  quoteId: string,
  dueAt: Date | null,
): Promise<boolean> => {
  await getDb()
  const result = await Quote.update({ id: quoteId, workspaceId }, { dueAt })
  return (result.affected ?? 0) > 0
}

/**
 * Delete a quote, every revision of it, and every part and estimate under those.
 *
 * In one transaction and from the bottom up, because the foreign keys point that way and a half
 * deleted quote is worse than one that is still there.
 *
 * The customer is left alone: they are their own record, shared with every other quote addressed
 * to them, and deleting one job is not a statement about the company that asked for it.
 *
 * Locked revisions go too. The lock stops a superseded revision being *edited*, so that what was
 * sent stays what was sent; it is not a claim on the shop's filing cabinet, and a quote
 * somebody deletes is one they have decided they do not keep.
 *
 * Not one the customer has ordered, on any of its revisions: its payments and purchase orders are
 * the shop's only record of the money taken, and go with the revision they belong to. Refused as
 * `ordered`, under the hold a payment is recorded with, so a payment arriving now is not lost.
 */
export const deleteQuote = async (
  workspaceId: string,
  quoteId: string,
): Promise<'deleted' | 'not_found' | 'ordered'> => {
  const db = await getDb()
  // Captured inside the transaction, used after it commits: the stored objects are keyed by part,
  // so wiping them needs the ids the delete removed.
  let deletedPartIds: Array<string> = []
  const outcome = await db.transaction(async (manager) => {
    const quote = await manager.findOne(Quote, { where: { id: quoteId, workspaceId } })
    if (!quote) {
      return 'not_found'
    }
    const revisions = await manager.find(QuoteRevision, { where: { quoteId } })
    const revisionIds = revisions.map((revision) => revision.id)
    const open = revisions.find((revision) => revision.lockedAt === null)
    if (open) {
      await holdRevision(manager, open.id)
    }
    if ((await orderedRevisionIds(manager, revisionIds)).size > 0) {
      return 'ordered'
    }
    if (revisionIds.length > 0) {
      const parts = await manager.find(Part, { where: { revisionId: In(revisionIds) } })
      const partIds = parts.map((part) => part.id)
      deletedPartIds = partIds
      if (partIds.length > 0) {
        await manager.delete(PartEstimate, { partId: In(partIds) })
        await manager.delete(Part, { id: In(partIds) })
      }
      await manager.delete(QuoteRevision, { id: In(revisionIds) })
    }
    await manager.delete(Quote, { id: quoteId })
    return 'deleted'
  })
  // The stored artifacts, once the rows that pointed at them are gone. After the commit and
  // best-effort, so a storage hiccup cannot fail a delete the database has already made.
  if (outcome === 'deleted') {
    await purgePartArtifacts(workspaceId, deletedPartIds)
    await purgeQuoteStorage(workspaceId, quoteId)
  }
  return outcome
}

/** Why a write was refused, when "not found" would be the wrong thing to tell someone. */
export type WriteFailure = 'not_found' | 'locked'

/** What a person can say about a quote from its menu. */
export type QuoteStage = 'open' | 'estimated' | 'sent' | 'won' | 'lost'

/**
 * Move a quote's open revision along, or back to the start.
 *
 * `estimated` is not a stamp — it signs every part off, and the status follows from the parts
 * saying so. Moving there from sent, won or lost also clears `sentAt`, `outcome` and `wonLines`,
 * which takes the quote back to it. There is nothing else "having a quote" could mean that the
 * parts do not already record, which is why the stamp that used to sit here is gone.
 *
 * `sent`, `won` and `lost` all sign the parts off too, because each of them says the parts were
 * priced, and a quote reading Sent over a list of parts still marked pending is two answers to
 * one question. `won` and `lost` also stamp `sentAt` if it is not set: a quote cannot come back
 * answered without having gone out, whatever order somebody pressed the menu items in.
 *
 * A stamp already set is kept rather than refreshed, so answering, reopening and answering again
 * does not silently rewrite the day it first went out.
 *
 * Reopening clears the stamps but does not un-sign the parts. A stamp says where the quote has
 * got to and can be taken back; a part's sign-off says somebody checked the numbers, and
 * reopening a quote does not unsee that.
 *
 * Signing parts off is refused while one is not priced: `no_part_made`, naming it, for an assembly
 * with no part marked and made, `not_priced` for one without times of its own plan, and
 * `stock_size_pending`, naming it, for one cut from a body of its file whose part has no size yet.
 *
 * An ordered revision's stage is refused rather than moved. It is won, or lost once the shop has
 * refunded the payment — which the refund sets, not this.
 */
export const setQuoteStage = async (
  workspaceId: string,
  quoteId: string,
  stage: QuoteStage,
  revisionId?: string,
  /** The template an emailed revision went out with, recorded beside its sent stamp. */
  templateId?: string,
): Promise<'saved' | StageRefusal> => {
  const db = await getDb()
  return db.transaction(async (manager) => {
    const moved = await moveQuoteStage(manager, workspaceId, quoteId, stage, revisionId, templateId)
    return isStageRefusal(moved) ? moved : ('saved' as const)
  })
}

/** Why a quote's stage was not moved. */
export type StageRefusal =
  | 'not_found'
  | 'superseded'
  | 'ordered'
  | 'not_priced'
  | StockSizeRefusal
  | NoPartMadeRefusal

export const isStageRefusal = (moved: QuoteRevision | StageRefusal): moved is StageRefusal =>
  typeof moved === 'string' || 'error' in moved

/**
 * {@link setQuoteStage} inside a transaction the caller holds, answering the revision it moved:
 * for a caller with more to write under the same hold, as `markQuoteWon` has.
 */
export const moveQuoteStage = async (
  manager: EntityManager,
  workspaceId: string,
  quoteId: string,
  stage: QuoteStage,
  revisionId?: string,
  templateId?: string,
): Promise<QuoteRevision | StageRefusal> => {
  const revision = await editableRevision(manager, workspaceId, quoteId)
  if (typeof revision === 'string') {
    return revision
  }
  // The caller can name the revision it believes it is stamping, so an email composed for one
  // revision is never recorded as the sent copy of another.
  if (revisionId && revision.id !== revisionId) {
    return 'superseded'
  }
  // Held, as every write to its parts' times and approvals is: what is found priced is what is
  // signed off. Revised or ordered since it was read, it is no longer the open revision.
  const held = await holdRevision(manager, revision.id)
  if (held !== 'open') {
    return held === 'ordered' ? 'ordered' : 'not_found'
  }
  // Signing parts off signs off their prices: every part needs times from its own plan.
  const refused = stage === 'open' ? null : await unpriced(manager, revision.id)
  if (refused !== null) {
    return refused
  }
  const now = new Date()
  const answered = stage === 'won' || stage === 'lost'
  // Only the stamps are stored; `estimated` is read back off the parts marked below, once the
  // stamps are cleared: moving there from sent, won or lost takes the quote back to it.
  revision.sentAt = stage === 'sent' || answered ? (revision.sentAt ?? now) : null
  revision.outcome = answered ? stage : null
  // What was chosen belongs to the win it was recorded with (`markQuoteWon` writes it).
  revision.wonLines = null
  if (stage === 'sent' && templateId) {
    revision.templateId = templateId
  }
  await manager.save(revision)

  if (stage !== 'open') {
    await completeParts(manager, revision.id, now)
  }
  return revision
}

/** A quote refused sign-off, sending or an order: an assembly on it has no part made. */
export interface NoPartMadeRefusal {
  error: 'no_part_made'
  message: string
}

/**
 * The first assembly on the revision's quote — not No quote — with no part made (`assemblyMade`:
 * none marked and counted above 0), named (`noPartMarked`); null for none. `parts` are every part
 * of the quote's assemblies.
 */
export const noPartMadeRefusal = async (
  manager: EntityManager,
  revisionId: string,
  parts: ReadonlyArray<Pick<Part, 'assemblyId'> & PartCount>,
): Promise<NoPartMadeRefusal | null> => {
  const assemblies = await manager.find(Assembly, {
    select: { id: true, name: true },
    where: { revisionId, noQuote: false },
    order: { position: 'ASC', createdAt: 'ASC' },
  })
  const unmade = assemblies.find(
    (assembly) =>
      !assemblyMade(
        parts
          .filter((part) => part.assemblyId === assembly.id)
          .map((part) => ({ count: countPerAssembly(part) })),
      ),
  )
  return unmade ? { error: 'no_part_made', message: noPartMarked(unmade.name) } : null
}

/**
 * Why a part on the revision's quote is not priced, if one is: an assembly on it with no part made
 * (`noPartMadeRefusal`), `not_priced` for one not priced from its own plan — no times, a plan
 * edited since, or one Toolpath is still planning — else one cut from a body of its file whose
 * part has no size yet (`stockSizeRefusal`). Null when every part made is.
 */
const unpriced = async (
  manager: EntityManager,
  revisionId: string,
): Promise<'not_priced' | StockSizeRefusal | NoPartMadeRefusal | null> => {
  const parts = await manager.find(Part, {
    select: {
      id: true,
      name: true,
      assemblyId: true,
      shapeIndex: true,
      length: true,
      width: true,
      height: true,
      shapeCount: true,
      stockBodiesTaken: true,
      countOverride: true,
      unmarked: true,
      pipeline: true,
      pipelineError: true,
      runFingerprint: true,
      plannedJobId: true,
      pipelineJobId: true,
      machiningStock: true,
      materialId: true,
      machineProfileId: true,
      toolCrib: true,
    },
    where: { revisionId, assembly: { noQuote: false } },
  })
  const none = await noPartMadeRefusal(manager, revisionId, parts)
  if (none) {
    return none
  }
  // A part counted 0 is not made, so it needs no times — but may be the size another is priced from.
  const states = await partStatesFor(parts.filter(partMade), manager)
  if ([...states.values()].some((state) => !isCurrent(state))) {
    return 'not_priced'
  }
  return stockSizeRefusal(parts, await stockBodyParts(parts, manager))
}

/**
 * Mark every assembly of a revision signed off, and so in Quote. An approval already given is left
 * alone, so this records when an assembly was checked rather than when the quote was sent. One left
 * off the quote is not signed off with it: it is not on the offer.
 */
export const completeParts = async (
  manager: EntityManager,
  revisionId: string,
  now: Date,
): Promise<void> => {
  await manager.update(
    Assembly,
    { revisionId, noQuote: false, completedAt: IsNull() },
    { completedAt: now },
  )
  await manager.update(Assembly, { revisionId, noQuote: false }, { stage: 'quote' })
}

/**
 * Revise a quote: lock the open revision and open the next one holding a copy of everything on it.
 *
 * One transaction, and in this order. Locking first is what makes the partial unique index over
 * `quoteId WHERE "lockedAt" IS NULL` the guard: two people revising the same quote at the same
 * moment both try to insert an open revision, and the database refuses the second rather than
 * leaving the quote with two editable versions. Both `number` and the open-revision index are
 * unique, so neither a duplicate number nor a fork can survive a race.
 *
 * Parts and their estimates are copied, so a revision starts where the last one finished and is
 * adjusted rather than rebuilt — which is what revising a quote is. The stage stamps are not
 * copied, and neither is a part's sign-off: a new revision has not been sent or checked
 * over, whatever became of the one before it, so a part in Quote is copied into Estimate. The
 * Engine ids travel with the parts, because a copied part is the same CAD file.
 *
 * Copying is a loop rather than one `INSERT … SELECT` because each part's estimate has to be
 * attached to the *new* part, and a set-based insert does not hand back which source row each new
 * id came from. A revision holds a few parts and this runs when someone asks for it.
 */
export const createRevision = async (
  workspaceId: string,
  quoteId: string,
): Promise<QuoteRevision | WriteFailure> => {
  const db = await getDb()
  return db.transaction(async (manager) => {
    const current = await openRevision(manager, workspaceId, quoteId)
    if (!current) {
      return 'not_found'
    }
    current.lockedAt = new Date()
    await manager.save(current)

    const next = await manager.save(
      // The charges, rates and lead time travel with the parts: a revised quote is the same order,
      // and it still ships. A revision with no lead time — none set, cleared, or unreadable — takes
      // up the shop's default. The note and the presentation do not travel — those are said afresh
      // about the new version.
      manager.create(QuoteRevision, {
        quoteId,
        number: current.number + 1,
        lineItems: current.lineItems,
        appliedJobLineItems: current.appliedJobLineItems,
        estimateProfileId: current.estimateProfileId,
        leadTime: toLeadTime(current.leadTime) ?? (await defaultLeadTime(manager, workspaceId)),
        payBy: current.payBy,
      }),
    )

    // The assemblies first, each part copied into its assembly's copy.
    const assemblies = await manager.find(Assembly, {
      where: { revisionId: current.id },
      order: { position: 'ASC', createdAt: 'ASC' },
    })
    const copied = new Map<string, string>()
    for (const assembly of assemblies) {
      const copy = await manager.save(
        manager.create(Assembly, {
          revisionId: next.id,
          name: assembly.name,
          sourceFilename: assembly.sourceFilename,
          engineFileId: assembly.engineFileId,
          // Plan and Estimate stay where they are; only the approval is the old revision's alone,
          // so Quote is copied into Estimate.
          stage: assembly.stage === 'quote' ? 'estimate' : assembly.stage,
          quantity: assembly.quantity,
          // Left off the quote stays left off: the new revision is the same order.
          noQuote: assembly.noQuote,
          // Where its deliveries are set travels with its parts' options, copied below.
          deliveryMode: assembly.deliveryMode,
          // The defaults its setups start with travel too.
          machineProfileId: assembly.machineProfileId,
          toolCrib: assembly.toolCrib,
          workholding: assembly.workholding,
          position: assembly.position,
        }),
      )
      copied.set(assembly.id, copy.id)
    }
    /** The copy's `assemblyId`, left unset where its assembly was not copied. */
    const assemblyCopyOf = (assemblyId: string): { assemblyId?: string } => {
      const copy = copied.get(assemblyId)
      return copy === undefined ? {} : { assemblyId: copy }
    }
    // Then their shapes, each naming its part's copy once that is made.
    const shapes =
      copied.size > 0
        ? await manager.find(AssemblyShape, {
            where: { assemblyId: In([...copied.keys()]) },
            order: { shapeIndex: 'ASC' },
          })
        : []
    const copiedShapes = new Map<string, string>()
    for (const shape of shapes) {
      const copy = await manager.save(
        manager.create(AssemblyShape, {
          ...assemblyCopyOf(shape.assemblyId),
          shapeIndex: shape.shapeIndex,
          bodyIndex: shape.bodyIndex,
          name: shape.name,
          bodies: shape.bodies,
          count: shape.count,
          enginePartId: shape.enginePartId,
          // The same Toolpath part, so the same display mesh: followed on the copy too while pending.
          meshJobId: shape.meshJobId,
          meshStatus: shape.meshStatus,
          meshBounds: shape.meshBounds,
          meshFailure: shape.meshFailure,
          partId: null,
        }),
      )
      copiedShapes.set(shape.id, copy.id)
    }
    const copiedParts = new Map<string, string>()
    const parts = await manager.find(Part, {
      where: { revisionId: current.id },
      order: { position: 'ASC', createdAt: 'ASC' },
    })
    for (const part of parts) {
      const copy = await manager.save(
        manager.create(Part, {
          revisionId: next.id,
          ...assemblyCopyOf(part.assemblyId),
          shapeId: part.shapeId === null ? null : (copiedShapes.get(part.shapeId) ?? null),
          name: part.name,
          material: part.material,
          finish: part.finish,
          length: part.length,
          width: part.width,
          height: part.height,
          materialId: part.materialId,
          machineProfileId: part.machineProfileId,
          estimateProfileId: part.estimateProfileId,
          processId: part.processId,
          toolCrib: part.toolCrib,
          stockProfileId: part.stockProfileId,
          machiningStock: part.machiningStock,
          stockVersion: part.stockVersion,
          // Checked against the same rules, as its copied flags were.
          dfmRuleSetIds: part.dfmRuleSetIds,
          enginePartId: part.enginePartId,
          analysisJobId: part.analysisJobId,
          planJobId: part.planJobId,
          planId: part.planId,
          // The same file and body: the copy is the same part of it.
          engineFileId: part.engineFileId,
          bodyIndex: part.bodyIndex,
          shapeIndex: part.shapeIndex,
          shapeCount: part.shapeCount,
          countOverride: part.countOverride,
          // Marked or not as it was: a body not marked stays a body on the copy.
          unmarked: part.unmarked,
          // The same stock (a body with it, above), and the same bodies of its shape taken: the
          // same count.
          stockBodiesTaken: part.stockBodiesTaken,
          // The same run, for the same inputs: its times land on the copy, stamped as they would.
          runFingerprint: part.runFingerprint,
          // Where it stands at Toolpath travels too: the same job, the same times — which land on
          // the copy alone, the locked part below no longer waiting on them.
          pipeline: part.pipeline,
          pipelineJobId: part.pipelineJobId,
          pipelineError: part.pipelineError,
          pipelineMoves: 1,
          // Not `plannedJobId`: a hint for the page, which the copy's next look notes for itself.
          // The same Toolpath part, so the directions being added to it are the copy's too.
          directionsJobId: part.directionsJobId,
          directionsAsked: part.directionsAsked,
          directionsVersion: part.directionsVersion,
          // The colours picked for its rows, and before them its directions: drawn the same.
          directionColors: part.directionColors,
          rowColors: part.rowColors,
          sourceFilename: part.sourceFilename,
          position: part.position,
        }),
      )
      copiedParts.set(part.id, copy.id)
      const estimate = await manager.findOne(PartEstimate, { where: { partId: part.id } })
      // A locked revision is a record: it keeps the times it has, and none that land after. Off
      // its job, what that job had planned is no longer news to it either (as `movePipeline`).
      if (part.pipelineJobId !== null) {
        await manager.update(
          Part,
          { id: part.id },
          estimate?.baseline
            ? { pipeline: 'ready', pipelineJobId: null, pipelineError: null, plannedJobId: null }
            : holdingOf(part) === 'file'
              ? {
                  // A file still being read, or made parts of: never a part on this revision.
                  pipeline: 'inspection_failed',
                  pipelineJobId: null,
                  pipelineError:
                    'Revised before its file was read; it is read on the new revision.',
                  plannedJobId: null,
                }
              : holdingOf(part) === 'model'
                ? {
                    // A part of a file never sent its first analysis: its model was never read.
                    pipeline: 'analysis_failed',
                    pipelineJobId: null,
                    pipelineError:
                      'Revised before it was sent to Toolpath; it is sent from the new revision.',
                    plannedJobId: null,
                  }
                : {
                    pipeline: 'plan_failed',
                    pipelineJobId: null,
                    pipelineError:
                      'Revised before its machining times came; they are on the new revision.',
                    plannedJobId: null,
                  },
        )
      }
      if (estimate) {
        // The edits and the cached analysis travel with the part, because a copied part is the
        // same CAD file and the same corrections still apply to it.
        await manager.save(
          manager.create(PartEstimate, {
            partId: copy.id,
            patches: estimate.patches,
            feedOverride: estimate.feedOverride,
            userLines: estimate.userLines,
            defaultLineItems: estimate.defaultLineItems,
            baseline: estimate.baseline,
            baselineFetchedAt: estimate.baselineFetchedAt,
            dfm: estimate.dfm,
            // A revised quote keeps its options, ids and all: the same offer, still on the table.
            offer: estimate.offer,
          }),
        )
      }
      // The plan as edited travels too: it is the same part, planned the same way.
      const draft = await manager.findOne(PartPlanDraft, { where: { partId: part.id } })
      if (draft) {
        await manager.save(
          manager.create(PartPlanDraft, {
            partId: copy.id,
            plan: draft.plan,
            // With its version, which its plan is stamped with (`stampedPlan`).
            version: draft.version,
            setups: draft.setups,
            kernelVersion: draft.kernelVersion,
            doneRegions: draft.doneRegions,
            // Done faces mean nothing without the kernel that numbered them.
            doneKernelVersion: draft.doneKernelVersion,
            additionalDirections: draft.additionalDirections,
            threads: draft.threads,
            holeSplits: draft.holeSplits,
          }),
        )
      }
      // Its files' links too; the files are the quote's and are not copied.
      const links = await manager.find(QuoteFilePart, { where: { partId: part.id } })
      await manager.save(
        links.map(({ fileId }) => manager.create(QuoteFilePart, { fileId, partId: copy.id })),
      )
    }
    // A shape whose part was copied names the copy; one with none, never marked or its part
    // deleted, stays without.
    for (const shape of shapes) {
      const shapeId = copiedShapes.get(shape.id)
      const partId = shape.partId === null ? undefined : copiedParts.get(shape.partId)
      if (shapeId && partId) {
        await manager.update(AssemblyShape, { id: shapeId }, { partId })
      }
    }
    return next
  })
}
