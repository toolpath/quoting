import type { WorkspaceAccess } from '../auth/setup'
import type { Payouts } from './payouts'

/**
 * How a quoting server takes payment for its quotes: the `payments` option of
 * `createQuotingServer`. Build it with the functions below, or leave it out to take no payments;
 * `optionsFromEnv` (`server/options.ts`) builds it from the `STRIPE_*` settings.
 *
 * ```ts
 * createQuotingServer({
 *   auth,
 *   payments: stripePayments({
 *     secretKey: process.env.STRIPE_SECRET_KEY!,
 *     publishableKey: process.env.STRIPE_PUBLISHABLE_KEY!,
 *     webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
 *   }),
 * })
 * ```
 */
export interface QuotingPayments {
  /** The Stripe account every payment is taken with. */
  stripe: StripeAccount
  /**
   * For an app that serves many businesses: each is paid into an account of its own, and the
   * account above is the platform's. Null: payments land in the account above, the one business's
   * own.
   */
  payouts: Payouts | null
}

/** A Stripe account's keys, checked. */
export interface StripeAccount {
  /** `sk_…`, used only on the server. Never sent to the browser. */
  secretKey: string
  /** `pk_…`, sent to the browser to load Stripe.js on the payment page. */
  publishableKey: string
  /**
   * `whsec_…` of the endpoint registered at `/api/stripe/webhook`, or null for none. Without it the
   * app still records every payment whose customer stayed on the page until it finished; the
   * webhook records the ones who left.
   */
  webhookSecret: string | null
}

/** What `stripePayments` takes. Each option names its environment variable. */
export interface StripeAccountOptions {
  /** `STRIPE_SECRET_KEY` */
  secretKey: string
  /** `STRIPE_PUBLISHABLE_KEY` */
  publishableKey: string
  /** `STRIPE_WEBHOOK_SECRET` */
  webhookSecret?: string | undefined
}

const requiredKey = (name: string, value: string): string => {
  const present = value.trim()
  if (!present) {
    throw new Error(`Stripe payments need ${name}.`)
  }
  return present
}

const optionalSecret = (value: string | undefined): string | null => {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

const stripeAccount = (options: StripeAccountOptions): StripeAccount => ({
  secretKey: requiredKey('secretKey (STRIPE_SECRET_KEY)', options.secretKey),
  publishableKey: requiredKey('publishableKey (STRIPE_PUBLISHABLE_KEY)', options.publishableKey),
  webhookSecret: optionalSecret(options.webhookSecret),
})

/** Payments land in one Stripe account: the business's own. */
export const stripePayments = (account: StripeAccountOptions): QuotingPayments => ({
  stripe: stripeAccount(account),
  payouts: null,
})

/**
 * Refuses payments that do not fit the workspace access: an app that serves one organization pays
 * it into its own account, and an app that serves many has one account per business to pay into.
 */
export const checkPayments = (payments: QuotingPayments | null, access: WorkspaceAccess): void => {
  if (!payments) {
    return
  }
  const { servesOne } = access
  if (servesOne && payments.payouts) {
    throw new Error(
      'A single-workspace app takes payments into its own Stripe account: build them with stripePayments, without payouts.',
    )
  }
  if (!servesOne && !payments.payouts) {
    throw new Error(
      'An app that serves many organizations pays each business into its own account: its payments need payouts.',
    )
  }
}
