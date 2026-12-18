import { randomUUID } from 'node:crypto'
import { IsNull, type EntityManager } from 'typeorm'
import { payTotal } from '../../src/pay/pay-total'
import { getDb } from '../data/db'
import type { PaidCharge, PaidExpedite, PaidLine } from '../data/entities/quote-payment'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { QuoteRevision } from '../data/entities/quote-revision'
import { safeName } from './part-artifacts'
import { customerPaidLines } from './pay-lines'
import { getObjectStore } from './storage'
import { isObject } from '../../src/common/is-record'
import { failure, log } from '../log'

/**
 * A revision's purchase order: the PDF in the object store and the row that records it, kept in
 * step.
 *
 * Everything here is keyed by ids the caller has already scoped — by the payment link's token on
 * the customer's side, by the workspace on the shop's. Which revisions may take a purchase order at
 * all is the payment page's rule and lives with it, in `payments.ts`.
 *
 * The file is a stranger's: it arrives over a link with no sign-in behind it. So it is checked to
 * be a PDF before it is kept, stored under a key made from a fresh id rather than its own name,
 * and handed back only to the shop, only as a download.
 */

export const PURCHASE_ORDER_CONTENT_TYPE = 'application/pdf'

const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

/**
 * Whether bytes open the way a PDF does. The type a browser claims for a file is the uploader's
 * word; the header is the file's own.
 */
export const looksLikePdf = (bytes: Uint8Array): boolean =>
  bytes.byteLength > PDF_HEADER.length && PDF_HEADER.every((byte, at) => bytes[at] === byte)

const FILENAME_LIMIT = 100
const FALLBACK_FILENAME = 'purchase-order.pdf'

/**
 * An uploaded file's name as it is kept, without `extension`: its basename, safe characters only,
 * no longer than a person reads. Null when no letter or digit is left to recognize it by.
 */
export const filenameStem = (name: string, extension: RegExp): string | null => {
  const basename = name.split(/[/\\]/).pop() ?? ''
  const stem = safeName(basename).replace(extension, '').slice(0, FILENAME_LIMIT)
  return basename !== '' && /[A-Za-z0-9]/.test(stem) ? stem : null
}

/** The uploaded file's name as it is kept, ending `.pdf` since that is what the bytes are. */
export const purchaseOrderFilename = (name: string): string => {
  const stem = filenameStem(name, /\.pdf$/i)
  return stem === null ? FALLBACK_FILENAME : `${stem}.pdf`
}

/** Everything stored for one quote sits under this prefix, so a deleted quote is wiped in one call. */
export const quotePrefix = (workspaceId: string, quoteId: string): string =>
  `orgs/${workspaceId}/quotes/${quoteId}/`

/**
 * The object store key for a purchase order — named by its row's id. Two uploads of the same file
 * therefore never share a key, and the one that loses the race cannot overwrite the one that won.
 */
export const purchaseOrderKey = (workspaceId: string, quoteId: string, id: string): string =>
  `${quotePrefix(workspaceId, quoteId)}purchase-orders/${id}.pdf`

/**
 * What the customer ordered with the file: each assembly at its quantity, the charges, and the faster
 * lead time when they took one.
 */
export interface PurchaseOrderChoice {
  currency: string
  lines: Array<PaidLine>
  charges: Array<PaidCharge>
  expedite: PaidExpedite | null
}

/** A purchase order as the payment page and the quote report it. */
export interface PurchaseOrderSummary extends PurchaseOrderChoice {
  filename: string
  sizeBytes: number
  uploadedAt: string
  /** The parts as chosen, every charge and the expedite, totalled the way the payment page does. */
  total: number
  /** When the shop confirmed it, which won the quote and locked the revision; null until then. */
  confirmedAt: string | null
}

type StoredFields = Pick<
  QuotePurchaseOrder,
  'filename' | 'sizeBytes' | 'currency' | 'lines' | 'charges' | 'expedite' | 'confirmedAt'
>

const toSummary = (order: StoredFields, uploadedAt: Date): PurchaseOrderSummary => ({
  filename: order.filename,
  sizeBytes: order.sizeBytes,
  uploadedAt: uploadedAt.toISOString(),
  currency: order.currency,
  lines: customerPaidLines(order.lines),
  charges: order.charges,
  expedite: order.expedite,
  total: payTotal(order.lines, order.charges, order.expedite),
  confirmedAt: order.confirmedAt?.toISOString() ?? null,
})

/** A stored purchase order as the payment page and the quote report it. */
export const purchaseOrderSummary = (
  order: StoredFields & Pick<QuotePurchaseOrder, 'createdAt'>,
): PurchaseOrderSummary => toSummary(order, order.createdAt)

/** The purchase order uploaded for a revision, or null when there is none. */
export const purchaseOrderFor = async (
  revisionId: string,
): Promise<PurchaseOrderSummary | null> => {
  await getDb()
  const order = await QuotePurchaseOrder.findOne({ where: { revisionId } })
  return order ? purchaseOrderSummary(order) : null
}

export interface PurchaseOrderTarget {
  workspaceId: string
  quoteId: string
  revisionId: string
}

export interface StoredPurchaseOrder {
  id: string
  summary: PurchaseOrderSummary
}

/** A purchase order's bytes, in the object store, waiting for the row that names them. */
export interface KeptPurchaseOrderFile {
  id: string
  target: PurchaseOrderTarget
  key: string
  filename: string
  sizeBytes: number
}

/**
 * Put a purchase order's bytes in the object store — the first half of keeping one.
 *
 * Bytes first, then the row, so a row never names bytes that are not there. The caller writes the
 * row with {@link insertPurchaseOrder}, and removes these with {@link discardPurchaseOrderFile} if
 * that row is never written.
 */
export const keepPurchaseOrderFile = async (
  target: PurchaseOrderTarget,
  file: { filename: string; bytes: Uint8Array },
): Promise<KeptPurchaseOrderFile> => {
  const id = randomUUID()
  const key = purchaseOrderKey(target.workspaceId, target.quoteId, id)
  await getObjectStore().put(key, file.bytes, PURCHASE_ORDER_CONTENT_TYPE)
  return {
    id,
    target,
    key,
    filename: purchaseOrderFilename(file.filename),
    sizeBytes: file.bytes.byteLength,
  }
}

/**
 * Write the row for kept bytes, with what the customer chose, unless the revision has one already.
 *
 * The insert is the decision: the unique index lets one row in per revision and quietly turns a
 * second away, without failing the transaction it runs in.
 */
export const insertPurchaseOrder = async (
  manager: EntityManager,
  kept: KeptPurchaseOrderFile,
  choice: PurchaseOrderChoice,
): Promise<StoredPurchaseOrder | 'already_uploaded'> => {
  const { id, target, key, filename, sizeBytes } = kept
  const result = await manager
    .createQueryBuilder()
    .insert()
    .into(QuotePurchaseOrder)
    .values({ id, revisionId: target.revisionId, storageKey: key, filename, sizeBytes, ...choice })
    .orIgnore()
    .returning(['createdAt'])
    .execute()
  // The rows the statement wrote: this one, or none when the revision already had one.
  const createdAt = insertedAt(result.raw)
  if (createdAt === null) {
    return 'already_uploaded'
  }
  return {
    id,
    summary: toSummary({ filename, sizeBytes, ...choice, confirmedAt: null }, createdAt),
  }
}

/** When the row an insert returned was created, or null when it wrote none. */
const insertedAt = (raw: unknown): Date | null => {
  const rows: Array<unknown> = Array.isArray(raw) ? raw : []
  const [row] = rows
  if (row === undefined) {
    return null
  }
  const createdAt = isObject(row) ? row.createdAt : undefined
  if (!(createdAt instanceof Date) && typeof createdAt !== 'string') {
    throw new Error('The purchase order insert returned no creation time')
  }
  return new Date(createdAt)
}

/** Remove kept bytes whose row was never written — their own key, which nothing else points at. */
export const discardPurchaseOrderFile = (kept: KeptPurchaseOrderFile): Promise<void> =>
  removeBytes(kept.key)

/** Delete stored bytes whose row is gone or never was — best effort, logged, never thrown. */
export const removeBytes = async (key: string): Promise<void> => {
  try {
    await getObjectStore().delete(key)
  } catch (err) {
    log.error('Deleting a stored object failed', { storageKey: key, ...failure(err) })
  }
}

/** A revision's purchase order, if the revision is this workspace's and this quote's. */
export const findWorkspacePurchaseOrder = async (
  workspaceId: string,
  quoteId: string,
  revisionId: string,
): Promise<QuotePurchaseOrder | null> => {
  await getDb()
  const revision = await QuoteRevision.createQueryBuilder('revision')
    .innerJoin('revision.quote', 'quote')
    .where('revision.id = :revisionId', { revisionId })
    .andWhere('revision.quoteId = :quoteId', { quoteId })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .getOne()
  return revision ? QuotePurchaseOrder.findOne({ where: { revisionId: revision.id } }) : null
}

/**
 * The PDF of a revision's purchase order, for the shop to download. Null when the revision is not
 * this workspace's, has no purchase order, or its bytes are gone.
 */
export const readPurchaseOrder = async (
  workspaceId: string,
  quoteId: string,
  revisionId: string,
): Promise<Uint8Array | null> => {
  const order = await findWorkspacePurchaseOrder(workspaceId, quoteId, revisionId)
  return order ? getObjectStore().get(order.storageKey) : null
}

/**
 * Remove a revision's purchase order — the shop's answer to a wrong file. The row goes first,
 * which is what lets the customer upload again; the bytes after, best effort, since nothing can
 * reach them once the row is gone.
 *
 * Not once it is confirmed: then it is the record of what the customer ordered, as a payment is,
 * and the revision is locked on it. The delete itself says so, so a confirm that lands between
 * the read and the delete is not undone.
 */
export const removePurchaseOrder = async (
  workspaceId: string,
  quoteId: string,
  revisionId: string,
): Promise<'removed' | 'not_found' | 'confirmed'> => {
  const order = await findWorkspacePurchaseOrder(workspaceId, quoteId, revisionId)
  if (!order) {
    return 'not_found'
  }
  const { affected } = await QuotePurchaseOrder.delete({ id: order.id, confirmedAt: IsNull() })
  if (affected === undefined || affected === null || affected === 0) {
    return 'confirmed'
  }
  await removeBytes(order.storageKey)
  return 'removed'
}

/**
 * Delete everything stored for a quote whose rows are already gone — best-effort, logged. The
 * purchase order rows went with their revisions, and its files with the quote (they cascade);
 * this reclaims the bytes.
 */
export const purgeQuoteStorage = async (workspaceId: string, quoteId: string): Promise<void> => {
  try {
    await getObjectStore().deletePrefix(quotePrefix(workspaceId, quoteId))
  } catch (err) {
    log.error('Deleting the stored objects of a quote failed', {
      workspaceId,
      quoteId,
      ...failure(err),
    })
  }
}
