import type { Hono } from 'hono'
import type { Workspace } from '../data/entities/workspace'

/**
 * Paying many businesses, each into an account of its own: the `payouts` of `QuotingPayments`.
 *
 * An app that serves one business needs none: every payment lands in its own Stripe account. An
 * app that serves many brings payouts, and the payments code asks them the few things that differ
 * when each business is paid on its own: whether it can be charged for, where its money goes,
 * where it stands on the business form, and what routes that needs. Toolpath's hosted app builds
 * them on Stripe Connect.
 *
 * A business is named by its workspace's id. What the payouts know of it is theirs to keep, in a
 * place of their own: a workspace holds nothing of them.
 */
export interface Payouts {
  /** Whether money can be taken for this business now, from what this app last heard. */
  canCharge: (workspaceId: string) => Promise<boolean>
  /**
   * Ask again whether this business can be charged for, and answer that: for the places that would
   * otherwise trust an answer that can fall behind. When the question cannot be asked, the last
   * answer stands. Never throws.
   */
  refreshCanCharge: (workspaceId: string) => Promise<boolean>
  /**
   * Where a payment of `amount` (in minor units) for this business goes, or null when it has
   * nowhere to go yet.
   */
  destinationFor: (workspaceId: string, amount: number) => Promise<PaymentDestination | null>
  /** Whether the business's country can no longer change, because an account was opened in it. */
  countryFixed: (workspaceId: string) => Promise<boolean>
  /**
   * Where the business stands, for the payments section of the business form. Never throws: the
   * form must still open and save when the payment provider cannot be reached.
   */
  businessStatus: (workspaceId: string) => Promise<PayoutsStatus>
  /** The business form was saved: open or update the business's account to match. */
  businessSaved: (workspace: Workspace) => Promise<StripeRefusal | null>
  /** The routes the payouts need of their own, added beside the app's. */
  registerRoutes: (app: Hono) => void
}

/** Where a payment is moved on to: the business's account, and what the platform keeps of it. */
export interface PaymentDestination {
  accountId: string
  /** In minor units. */
  applicationFeeAmount: number
}

/** The payments section of the business form, as the payouts report it for the browser. */
export type PayoutsStatus = object

/**
 * Stripe refused to open the business's account. Stripe's sentence says why, and it is for whoever
 * runs the platform to read.
 */
export interface StripeRefusal {
  failure: 'stripe_refused'
  message: string
}
