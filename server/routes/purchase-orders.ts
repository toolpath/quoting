import type { Context, Hono } from 'hono'
import {
  PURCHASE_ORDER_CONTENT_TYPE,
  readPurchaseOrder,
  removePurchaseOrder,
} from '../lib/purchase-orders'
import { confirmPurchaseOrder, type PurchaseOrderConfirmFailure } from '../lib/payments'
import { workspaceGuard, pathId, text, UUID } from './http'

const NOT_FOUND = { error: 'not_found', message: 'No such purchase order.' } as const

/** The `revisionId` in the query, or null when it is missing or not an id. */
const queryRevisionId = (c: Context): string | null => {
  const revisionId = text(c.req.query('revisionId'))
  return revisionId && UUID.test(revisionId) ? revisionId : null
}

const invalidRevision = (c: Context): Response =>
  c.json({ error: 'invalid_revision', message: 'Choose a revision.' }, 400)

/** Why a purchase order was not confirmed, as the 409 the shop is shown. */
const CONFIRM_REFUSALS: Record<
  Exclude<PurchaseOrderConfirmFailure, 'not_found'>,
  { error: string; message: string }
> = {
  superseded: {
    error: 'superseded_revision',
    message: 'This revision has been revised. The purchase order is for an offer no longer open.',
  },
  ordered: {
    error: 'revision_ordered',
    message: 'The customer has already paid for this revision.',
  },
  closed: {
    error: 'quote_closed',
    message: 'This quote is marked lost. Reopen it before confirming the order.',
  },
  not_priced: {
    error: 'not_priced',
    message: 'Every part needs to be signed off and priced before the order can be confirmed.',
  },
  changed: {
    error: 'purchase_order_changed',
    message:
      'The quote’s prices changed after the customer ordered. Ask them for a new purchase order.',
  },
}

/**
 * The shop's side of a purchase order: reading the file a customer uploaded, confirming the order,
 * and removing a wrong file.
 *
 * Both name the revision, because each revision of a quote can have its own. The upload itself is
 * the customer's and lives with the payment page, in `pay.ts`.
 */
export const registerPurchaseOrders = (app: Hono): void => {
  /**
   * The uploaded PDF, as a download.
   *
   * The file is a stranger's and this origin is the one that holds the shop's key, so nothing
   * about how it is served is taken from the file: a fixed type the browser may not second-guess,
   * a fixed download name, and `attachment` so it is saved rather than opened here. The review
   * page shows it by fetching the bytes and wrapping them as a PDF itself.
   */
  app.get(
    '/api/quotes/:id/purchase-order',
    workspaceGuard(async ({ workspace }, c) => {
      const revisionId = queryRevisionId(c)
      if (!revisionId) {
        return invalidRevision(c)
      }
      const bytes = await readPurchaseOrder(workspace.id, pathId(c), revisionId)
      if (!bytes) {
        return c.json(NOT_FOUND, 404)
      }
      c.header('Content-Type', PURCHASE_ORDER_CONTENT_TYPE)
      c.header('Content-Disposition', 'attachment; filename="purchase-order.pdf"')
      c.header('X-Content-Type-Options', 'nosniff')
      c.header('Cache-Control', 'private, no-store')
      return c.body(new Uint8Array(bytes))
    }),
  )

  /** Remove a revision's purchase order — a wrong file — after which the customer can upload again. */
  app.delete(
    '/api/quotes/:id/purchase-order',
    workspaceGuard(async ({ workspace }, c) => {
      const revisionId = queryRevisionId(c)
      if (!revisionId) {
        return invalidRevision(c)
      }
      const removed = await removePurchaseOrder(workspace.id, pathId(c), revisionId)
      if (removed === 'not_found') {
        return c.json(NOT_FOUND, 404)
      }
      if (removed === 'confirmed') {
        return c.json(
          {
            error: 'purchase_order_confirmed',
            message: 'A confirmed purchase order is the record of the order and stays.',
          },
          409,
        )
      }
      return c.body(null, 204)
    }),
  )

  /** Accept the order: the quote is won and the revision locked at the prices ordered. */
  app.post(
    '/api/quotes/:id/purchase-order/confirm',
    workspaceGuard(async ({ workspace }, c) => {
      const revisionId = queryRevisionId(c)
      if (!revisionId) {
        return invalidRevision(c)
      }
      const result = await confirmPurchaseOrder(workspace.id, pathId(c), revisionId)
      if (result === 'not_found') {
        return c.json(NOT_FOUND, 404)
      }
      if (typeof result === 'string') {
        return c.json(CONFIRM_REFUSALS[result], 409)
      }
      return c.json({ purchaseOrder: result })
    }),
  )
}
