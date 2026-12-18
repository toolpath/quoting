import { In, IsNull, Not, type EntityManager } from 'typeorm'
import { isOrdered, type RevisionState, revisionStateOf } from '@toolpath/quoting'
import { Part } from '../data/entities/part'
import { QuotePayment } from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { QuoteRevision } from '../data/entities/quote-revision'

/*
  A revision's hold and its sent claim: whether it may still change, and taking back that it went
  out. Every write that changes what a revision quotes reads these, so they sit below those writes.
*/

/**
 * Whether the customer has ordered a revision: paid for it, or sent a purchase order the shop
 * confirmed.
 *
 * An ordered revision is closed to editing as surely as a locked one. Ordering stamps it won, and
 * the parts and prices on it are what the customer ordered; adding a part or moving the stage
 * would clear the stamp and leave an ordered quote reading New or Lost over parts nobody ordered.
 * Revising is still allowed — that is how a shop changes an order, with a new offer.
 */
export const isRevisionOrdered = async (
  manager: EntityManager,
  revisionId: string,
): Promise<boolean> => (await orderedRevisionIds(manager, [revisionId])).has(revisionId)

/**
 * Which of these revisions the customer has ordered, by {@link isRevisionOrdered}'s rule: the one
 * place that rule is written, for one revision or for a quote's whole list of them.
 */
export const orderedRevisionIds = async (
  manager: EntityManager,
  revisionIds: ReadonlyArray<string>,
): Promise<Set<string>> => {
  if (revisionIds.length === 0) {
    return new Set()
  }
  const revisionId = In([...revisionIds])
  const paid = await manager.find(QuotePayment, {
    select: { revisionId: true },
    where: { revisionId, paidAt: Not(IsNull()) },
  })
  // Uploaded is not ordered: only the shop's confirmation makes a purchase order an order.
  const confirmed = await manager.find(QuotePurchaseOrder, {
    select: { revisionId: true },
    where: { revisionId, confirmedAt: Not(IsNull()) },
  })
  const paidIds = new Set(paid.map((payment) => payment.revisionId))
  const confirmedIds = new Set(confirmed.map((order) => order.revisionId))
  return new Set(
    revisionIds.filter((id) =>
      isOrdered({ paid: paidIds.has(id), purchaseOrderConfirmed: confirmedIds.has(id) }),
    ),
  )
}

/**
 * Hold a revision for the rest of the transaction, and say whether it may still change: `open`,
 * `locked` (superseded), or `ordered`. A write that changes which parts a revision quotes takes this
 * first, so two of them cannot race each other past the checks.
 */
export const holdRevision = async (
  manager: EntityManager,
  revisionId: string,
): Promise<RevisionState> => {
  const revision = await manager.findOne(QuoteRevision, {
    select: { id: true },
    where: { id: revisionId, lockedAt: IsNull() },
    lock: { mode: 'for_no_key_update' },
  })
  const locked = revision === null
  return revisionStateOf({
    locked,
    ordered: !locked && (await isRevisionOrdered(manager, revisionId)),
  })
}

/**
 * Take back the claim that a revision went out, and how it ended.
 *
 * `sentAt` and `outcome` are claims about a particular set of quoted parts. A part left off or put
 * back on changes that set, so the customer has not seen this version; left in place, the status
 * would read Sent over an offer nobody sent. Called in the same transaction as the write.
 */
export const unsendRevision = async (manager: EntityManager, revisionId: string): Promise<void> => {
  await manager.update(
    QuoteRevision,
    { id: revisionId },
    { sentAt: null, outcome: null, wonLines: null },
  )
}

/**
 * Unquote and unsend a revision with no part left on it, in the delete's transaction: the mirror of
 * adding one. `sentAt` is a claim about a set of parts, and a revision with none left has nothing
 * it could be about; left alone, the dashboard would go on saying a quote was sent when there is
 * nothing in it.
 */
export const unsendIfEmpty = async (manager: EntityManager, revisionId: string): Promise<void> => {
  if ((await manager.count(Part, { where: { revisionId } })) === 0) {
    await unsendRevision(manager, revisionId)
  }
}

/**
 * A change that moves what a sent revision offers (D32): the revision is unsent — but only when
 * the person said so (`unsend`), having been asked; otherwise it is refused as `would_unsend`,
 * which the browser asks about and sends again (`withUnsendRetry`). A revision not sent passes.
 * Whether the part's estimate must be approved again is the caller's, with its own estimate write:
 * a regroup or a time change takes approval back, an edited plan reads New without it.
 */
export const unsendForChange = async (
  manager: EntityManager,
  revisionId: string,
  unsend: boolean,
): Promise<true | 'would_unsend'> => {
  const revision = await manager.findOneBy(QuoteRevision, { id: revisionId })
  if (!revision?.sentAt) {
    return true
  }
  if (!unsend) {
    return 'would_unsend'
  }
  await unsendRevision(manager, revisionId)
  return true
}
