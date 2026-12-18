import { isRecord } from './offer/guards'

/**
 * The ways a customer may order from a quote's link: by card, by purchase order, or either. Kept
 * on the revision, since it is part of what was offered. Read by the browser and the server alike.
 */
export interface PayBy {
  card: boolean
  purchaseOrder: boolean
}

/** What a revision takes until somebody chooses otherwise. */
export const DEFAULT_PAY_BY: PayBy = { card: true, purchaseOrder: true }

/** What a request sent, or null where it is not two yes-or-no answers with one yes among them. */
export const parsePayBy = (value: unknown): PayBy | null => {
  if (!isRecord(value)) {
    return null
  }
  const { card, purchaseOrder } = value
  if (typeof card !== 'boolean' || typeof purchaseOrder !== 'boolean') {
    return null
  }
  return card || purchaseOrder ? { card, purchaseOrder } : null
}

/** A stored value read back; anything unreadable is the default. */
export const payByOf = (stored: unknown): PayBy => parsePayBy(stored) ?? DEFAULT_PAY_BY

/**
 * Whether the link's page takes a card: the shop allows it and the business can take payment.
 * Otherwise the page takes a purchase order.
 */
export const takesCard = (payBy: PayBy, paymentsReady: boolean): boolean =>
  payBy.card && paymentsReady

/**
 * Whether a choice leaves the customer a way to order. Card alone needs a business that can take
 * payment, or the link's page would offer nothing.
 */
export const leavesAWayToOrder = (payBy: PayBy, paymentsReady: boolean): boolean =>
  payBy.purchaseOrder || takesCard(payBy, paymentsReady)
