import Stripe from 'stripe'
import type { WorkspaceAccess } from '../auth/setup'
import { checkPayments, type QuotingPayments } from './payment-setup'
import type { PaymentDestination, Payouts } from './payouts'

/**
 * Every call this app makes to Stripe for a payment, and the payments this server was built with.
 *
 * Thin on purpose: each operation is the Stripe SDK's own with this app's inputs. The payments
 * module decides what to charge and what to record; this file only speaks Stripe. An app that pays
 * many businesses brings the calls for their accounts with its payouts (`payouts.ts`).
 */

let installed: QuotingPayments | null = null
let client: Stripe | null = null

/**
 * Takes payment as `payments` says, or takes none. Refuses payments that do not fit the workspace
 * access (`checkPayments`). One per process: the last install wins.
 */
export const installPayments = (
  payments: QuotingPayments | null,
  access: WorkspaceAccess,
): void => {
  checkPayments(payments, access)
  installed = payments
  client = null
}

/** The payments this server takes, or null when it takes none. */
export const installedPayments = (): QuotingPayments | null => installed

/**
 * The Stripe client, built on first use rather than at install, so a server that never charges
 * never constructs one.
 */
export const stripeClient = (): Stripe => {
  if (!installed) {
    throw new Error('This server takes no payments: build it with the payments option.')
  }
  return (client ??= new Stripe(installed.stripe.secretKey))
}

/** What the browser loads Stripe.js with, or null when this server takes no payments. */
export const publishableKey = (): string | null => installed?.stripe.publishableKey ?? null

/** Whether this deployment can take payment at all. */
export const paymentsEnabled = (): boolean => installed !== null

/** How this deployment pays many businesses, or null when it serves one or takes no payments. */
export const installedPayouts = (): Payouts | null => installed?.payouts ?? null

/**
 * Currencies Stripe counts in whole units rather than hundredths — ¥1,000 is `1000`, not `100000`.
 * Stripe's own list.
 */
const ZERO_DECIMAL = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
])

/** Currencies Stripe counts in thousandths, and wants rounded to the nearest ten of them. */
const THREE_DECIMAL = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND'])

/**
 * An amount as Stripe wants it: an integer in the currency's smallest unit.
 *
 * `$12.34` is `1234`; `¥1,000` is `1000`. Rounded, because the total is a sum of prices already
 * rounded to the cent, and floating point can leave `1233.9999999` where `1234` is meant.
 */
export const toMinorUnits = (amount: number, currency: string): number => {
  const code = currency.toUpperCase()
  if (ZERO_DECIMAL.has(code)) {
    return Math.round(amount)
  }
  if (THREE_DECIMAL.has(code)) {
    return Math.round(amount * 100) * 10
  }
  return Math.round(amount * 100)
}

/** The reverse, for showing a stored amount as money again. */
export const fromMinorUnits = (amount: number, currency: string): number => {
  const code = currency.toUpperCase()
  if (ZERO_DECIMAL.has(code)) {
    return amount
  }
  if (THREE_DECIMAL.has(code)) {
    return amount / 1000
  }
  return amount / 100
}

export interface CheckoutSessionInput {
  /**
   * When the quote stops being payable, if it ever does. A session open past it would take money
   * for an offer that has run out, so the form closes then — or as near as Stripe allows.
   */
  closesAt: Date | null
  /** In minor units — what {@link toMinorUnits} returns. */
  amount: number
  currency: string
  /** What the customer is paying for, as the form names it: `Quote XYZ-1234`. */
  name: string
  /** A line under the name — the parts, in a sentence. */
  description: string | null
  /** Where Stripe sends the customer back to, when a payment method leaves the page. */
  returnUrl: string
  /** Pre-filled on the form and used for Stripe's receipt. Null when the customer has none on file. */
  customerEmail: string | null
  /** Which revision this pays, for the Dashboard and the webhook. */
  metadata: Record<string, string>
  /**
   * With payouts, the business's account the amount is transferred to, and what the platform keeps
   * of it (`Payouts.destinationFor`). Null for one business, whose own account the charge simply
   * lands in.
   */
  destination: PaymentDestination | null
}

/**
 * How long a session stays payable. Stripe's default is a day, which is a day in which the quote
 * can be revised or re-priced under a form that still shows the old total; an hour is plenty to
 * pay in, and a customer who comes back later simply opens a fresh one. Stripe's floor is 30
 * minutes.
 */
const SESSION_LIFETIME_SECONDS = 60 * 60

/** The shortest life Stripe gives a session. */
const MIN_SESSION_SECONDS = 30 * 60

/**
 * When a session stops taking payment, in Unix seconds: an hour on, or when the quote closes if
 * that comes first. Never under Stripe's half-hour floor, so a quote opened in its last minutes is
 * payable for up to half an hour past its expiry — a form the customer started in time.
 */
export const sessionExpiresAt = (closesAt: Date | null, now: Date = new Date()): number => {
  const seconds = Math.floor(now.getTime() / 1000)
  const latest = seconds + SESSION_LIFETIME_SECONDS
  if (!closesAt) {
    return latest
  }
  const closes = Math.floor(closesAt.getTime() / 1000)
  return Math.min(latest, Math.max(seconds + MIN_SESSION_SECONDS, closes))
}

/**
 * Open a Checkout Session for one amount, with nothing set up in the Stripe account beforehand.
 *
 * An ad-hoc price: `price_data` states the amount inline, so a quote is charged without a Product
 * or Price having been created for it first. Stripe still generates a Product record for the line
 * as it goes — that is how ad-hoc pricing works — but nobody has to maintain a catalog, and each
 * quote is its own line with its own name.
 *
 * Embedded, so the form mounts inside this app's own page rather than sending the customer to
 * Stripe and back, and `redirect_on_completion: 'if_required'` so a card payment finishes where it
 * started; the return URL is for the payment methods that have to leave. Cards only, for now: a
 * bank transfer completes days later and would need the second webhook that reports it.
 */
export const createCheckoutSession = async (
  input: CheckoutSessionInput,
): Promise<{ id: string; clientSecret: string }> => {
  const session = await stripeClient().checkout.sessions.create({
    // Stripe's name for the form that mounts in the page — `embedded` under the API versions
    // before the SDK's current one.
    ui_mode: 'embedded_page',
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: input.currency.toLowerCase(),
          unit_amount: input.amount,
          product_data: {
            name: input.name,
            ...(input.description ? { description: input.description } : {}),
          },
        },
      },
    ],
    payment_method_types: ['card'],
    return_url: input.returnUrl,
    redirect_on_completion: 'if_required',
    expires_at: sessionExpiresAt(input.closesAt),
    ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
    metadata: input.metadata,
    payment_intent_data: {
      // On the charge itself too, so the payment reads as the quote in the Stripe Dashboard and
      // not only the session that opened it.
      description: input.name,
      metadata: input.metadata,
      /*
        A destination charge: the platform charges the card and Stripe moves the amount, less any
        platform fee, to the business's account. Stripe's own processing fee comes out of the
        platform's side, which is why the fee is a setting rather than a fact.

        `on_behalf_of` makes the business the settlement merchant. Stripe requires it when the
        platform and the business are in different regions — and onboarding takes a business from
        any country — and it is also what puts the business's name, not the platform's, on the
        customer's card statement.
      */
      ...(input.destination
        ? {
            on_behalf_of: input.destination.accountId,
            transfer_data: { destination: input.destination.accountId },
            ...(input.destination.applicationFeeAmount > 0
              ? { application_fee_amount: input.destination.applicationFeeAmount }
              : {}),
          }
        : {}),
    },
  })
  if (!session.client_secret) {
    throw new Error('Stripe returned a Checkout Session without a client secret.')
  }
  return { id: session.id, clientSecret: session.client_secret }
}

/**
 * What Stripe says about a session — asked of Stripe directly, with the secret key.
 *
 * This is the only fact the app records a payment on. The browser reports that the form finished,
 * and a webhook reports that a session completed, but neither is taken at its word: both lead here,
 * and only `payment_status: 'paid'` from this call marks a revision paid.
 */
export const retrieveCheckoutSession = (sessionId: string): Promise<Stripe.Checkout.Session> =>
  stripeClient().checkout.sessions.retrieve(sessionId)

/**
 * Close a session so its form can no longer take money. Stripe refuses one that has already
 * completed or expired, which the caller reads as "go and ask what became of it".
 */
export const expireCheckoutSession = async (sessionId: string): Promise<void> => {
  await stripeClient().checkout.sessions.expire(sessionId)
}

/**
 * Give back everything a paid session took.
 *
 * A destination charge is refunded with its transfer reversed and the platform's fee returned, so
 * the money comes back out of the business's account rather than the platform's and nobody keeps
 * a fee on a sale that did not happen. Keyed on the payment, so the browser and the webhook both
 * reporting the same unwanted payment refund it once.
 *
 * A caller that must be able to try again after a failure names the attempt. Stripe answers a
 * reused key with the first answer it gave, failures included, for a day — so one key per attempt
 * is what lets a retry reach Stripe. A second full refund of one charge is refused by Stripe with
 * `charge_already_refunded`, so fresh keys cannot give the money back twice.
 *
 * Throws when Stripe says the refund failed, as well as when it refuses to start one.
 */
export const refundCheckoutSession = async (
  session: Stripe.Checkout.Session,
  attemptId?: string,
): Promise<void> => {
  const paymentIntentId =
    typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id
  if (!paymentIntentId) {
    throw new Error(`Checkout Session ${session.id} has no payment to refund.`)
  }
  const intent = await stripeClient().paymentIntents.retrieve(paymentIntentId)
  const refund = await stripeClient().refunds.create(
    {
      payment_intent: paymentIntentId,
      ...(intent.transfer_data ? { reverse_transfer: true, refund_application_fee: true } : {}),
    },
    {
      idempotencyKey: attemptId
        ? `refund-${paymentIntentId}-${attemptId}`
        : `refund-${paymentIntentId}`,
    },
  )
  if (refund.status === 'failed' || refund.status === 'canceled') {
    throw new Error(`Refund ${refund.id} of Checkout Session ${session.id} ${refund.status}.`)
  }
}

/**
 * Whether Stripe refused a refund because the charge was refunded already — from its dashboard,
 * say. The money is back with the customer either way, which is all a refund asks.
 */
export const isAlreadyRefunded = (err: unknown): boolean =>
  typeof err === 'object' &&
  err !== null &&
  (err as { code?: string }).code === 'charge_already_refunded'

/**
 * A webhook delivery, verified against the signing secret of the endpoint it arrived at. Each
 * endpoint Stripe delivers to has its own secret — the platform's events and its connected
 * accounts' events come to two — so the route names the one it was registered with. Throws on a
 * bad signature.
 */
export const constructWebhookEvent = (
  payload: string,
  signature: string,
  secret: string,
): Stripe.Event => stripeClient().webhooks.constructEvent(payload, signature, secret)
