import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type Stripe from 'stripe'
import {
  MAX_PURCHASE_ORDER_BYTES,
  PURCHASE_ORDER_NOT_PDF,
  PURCHASE_ORDER_TOO_LARGE,
} from '../../src/pay/purchase-order'
import { parsePaySelection, type PaySelection } from '../../src/pay/pay-order'
import {
  completeCheckout,
  looksLikePayToken,
  payableQuote,
  payLogo,
  recordPaidSession,
  purchaseOrderRefusal,
  startCheckout,
  uploadPurchaseOrder,
  type PayState,
  type PurchaseOrderUploadFailure,
} from '../lib/payments'
import { payQuotePdf } from '../lib/pay-pdf'
import { looksLikePdf } from '../lib/purchase-orders'
import { constructWebhookEvent, installedPayments } from '../lib/stripe'
import { body, requestOrigin } from './http'
import { failure, log } from '../log'

/**
 * The payment page's API — the one part of this app a customer reaches, and the one part that
 * asks for no API key.
 *
 * The token in the path is the credential. It is minted for one revision when the shop asks for
 * the payment link, it is unguessable, and it admits its holder to that revision's payment page
 * and to nothing else: reading the quote as the customer sees it, downloading it as a PDF, opening a Checkout Session for
 * it, reporting that the form finished — and, where the shop takes one, uploading a purchase
 * order. Every one of those is scoped by the token, and a token that names
 * nothing answers 404 the way an unknown quote does.
 */

/** The `:token` from the path, or null when it is not even shaped like one. */
const pathToken = (c: Context): string | null => {
  const token = c.req.param('token') ?? ''
  return looksLikePayToken(token) ? token : null
}

const NOT_FOUND = { error: 'not_found', message: 'This payment link is not valid.' } as const

/** A refusal phrased from the page's state, for a checkout that cannot open. */
const notPayable = (c: Context, state: PayState): Response => {
  const message: Record<PayState['status'], string> = {
    payable: '',
    paid: 'This quote has already been paid.',
    refunded: 'This quote was paid and then refunded, so it cannot be paid again.',
    superseded: 'This quote has been revised. Ask for the current payment link.',
    closed: 'This quote is no longer open.',
    expired: 'This quote has expired.',
    not_ready: 'This quote is not ready to be paid yet.',
    unavailable: 'This app is not set up to take payments.',
  }
  return c.json({ error: `quote_${state.status}`, message: message[state.status], state }, 409)
}

/** Room for the multipart envelope around a file of the largest size taken. */
const PURCHASE_ORDER_BODY_LIMIT = MAX_PURCHASE_ORDER_BYTES + 64 * 1024

const TOO_LARGE = { error: 'file_too_large', message: PURCHASE_ORDER_TOO_LARGE } as const

const NOT_A_PDF = { error: 'invalid_purchase_order', message: PURCHASE_ORDER_NOT_PDF } as const

const NO_SUCH_LINK = { failure: 'not_found' } as const

const INCOMPLETE_SELECTION = {
  error: 'incomplete_selection',
  message: 'The options on this quote have changed. Choose an option for every item again.',
} as const

/** A form field that should hold JSON, read — or null when it is missing or is not JSON. */
const jsonField = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return null
  }
  try {
    return JSON.parse(value) as unknown
  } catch (_error) {
    return null
  }
}

/** Why a purchase order was not taken, as the answer the page shows. */
const purchaseOrderRefused = (c: Context, refusal: PurchaseOrderUploadFailure): Response => {
  switch (refusal.failure) {
    case 'not_found':
      return c.json(NOT_FOUND, 404)
    case 'not_accepted':
      return c.json(
        {
          error: 'purchase_order_not_accepted',
          message:
            refusal.state.status === 'expired'
              ? 'This quote has expired, so it cannot take a purchase order.'
              : 'This quote cannot take a purchase order right now.',
          state: refusal.state,
        },
        409,
      )
    case 'already_uploaded':
      return c.json(
        {
          error: 'purchase_order_exists',
          message: 'A purchase order has already been uploaded for this quote.',
        },
        409,
      )
    case 'incomplete':
      return c.json(INCOMPLETE_SELECTION, 400)
  }
}

/** A purchase order upload: the file, and what the customer chose alongside it. */
interface PurchaseOrderForm {
  file: File | null
  /** The option chosen of every part made, or null where the form named none it could read. */
  selection: PaySelection | null
}

/** The `file` and `selection` fields of an upload — empty when the body is not a form at all. */
const uploadedForm = async (c: Context): Promise<PurchaseOrderForm> => {
  try {
    const { file, selection } = await c.req.parseBody()
    return {
      file: file instanceof File ? file : null,
      selection: parsePaySelection(jsonField(selection)),
    }
  } catch (_error) {
    return { file: null, selection: null }
  }
}

export const registerPay = (app: Hono): void => {
  /** The quote as the customer reads it, and whether it can be paid. */
  app.get('/api/pay/:token', async (c) => {
    const token = pathToken(c)
    const quote = token ? await payableQuote(token) : null
    return quote ? c.json(quote) : c.json(NOT_FOUND, 404)
  })

  /**
   * The shop's logo, when the quote's template shows it. Its own route so the image is fetched
   * once and cached by the browser, rather than sent inside every refresh of the quote.
   */
  app.get('/api/pay/:token/logo', async (c) => {
    const token = pathToken(c)
    const logo = token ? await payLogo(token) : null
    if (!logo) {
      return c.json(NOT_FOUND, 404)
    }
    c.header('Content-Type', logo.mime)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Cache-Control', 'private, max-age=300')
    return c.body(new Uint8Array(logo.bytes))
  })

  /**
   * The quote as a PDF, for the customer to keep or pass on — the document the shop would send.
   * Always a download with a fixed type, never something the browser shows in place of the page.
   */
  app.get('/api/pay/:token/pdf', async (c) => {
    const token = pathToken(c)
    const pdf = token ? await payQuotePdf(token) : 'not_found'
    if (pdf === 'not_found') {
      return c.json(NOT_FOUND, 404)
    }
    if (pdf === 'not_ready') {
      return c.json(
        { error: 'quote_not_ready', message: 'This quote is being updated. Try again later.' },
        409,
      )
    }
    c.header('Content-Type', 'application/pdf')
    c.header('Content-Disposition', `attachment; filename="${pdf.filename}"`)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Cache-Control', 'private, no-store')
    return c.body(pdf.bytes)
  })

  /**
   * Open a Checkout Session at the options chosen: `{ selection: { [partId]: { quantityId,
   * deliveryId } } }` for every part made. Any other body answers `incomplete_selection`.
   *
   * The body carries choices, never a total. The server prices the choices against the offer and
   * answers with the client secret the embedded form mounts on, and the amount it will show.
   */
  app.post('/api/pay/:token/checkout', async (c) => {
    const token = pathToken(c)
    if (!token) {
      return c.json(NOT_FOUND, 404)
    }
    const input = await body(c)
    const result = await startCheckout(token, parsePaySelection(input.selection), requestOrigin(c))
    if ('clientSecret' in result) {
      return c.json(result)
    }
    switch (result.failure) {
      case 'not_found':
        return c.json(NOT_FOUND, 404)
      case 'not_payable':
        return notPayable(c, result.state)
      case 'incomplete':
        return c.json(INCOMPLETE_SELECTION, 400)
      case 'nothing_to_pay':
        return c.json(
          {
            error: 'nothing_to_pay',
            message: 'This quote comes to nothing, so there is nothing to pay.',
          },
          400,
        )
    }
  })

  /**
   * The form finished. Check with Stripe and record the payment if it went through; answer with
   * the page's state either way, which is what the page shows next.
   */
  app.post('/api/pay/:token/complete', async (c) => {
    const token = pathToken(c)
    const result = token ? await completeCheckout(token) : null
    return result ? c.json(result) : c.json(NOT_FOUND, 404)
  })

  /**
   * A purchase order, for a quote whose shop takes one, with the options the customer chose —
   * choices only, as at checkout; the server prices them.
   *
   * The one route that takes a file from somebody with no key, so it is the careful one, in this
   * order: the link is checked to name a quote that takes a purchase order before any of the body
   * is read; the body is then refused past the limit; and the file is judged by its own first bytes
   * rather than the type its sender claims. Nothing here hands the file back — only the shop,
   * signed in, can download it.
   */
  app.post(
    '/api/pay/:token/purchase-order',
    async (c, next) => {
      const token = pathToken(c)
      const refusal = token ? await purchaseOrderRefusal(token) : NO_SUCH_LINK
      if (refusal) {
        return purchaseOrderRefused(c, refusal)
      }
      await next()
      return undefined
    },
    bodyLimit({
      maxSize: PURCHASE_ORDER_BODY_LIMIT,
      onError: (c) => c.json(TOO_LARGE, 413),
    }),
    async (c) => {
      const { file, selection } = await uploadedForm(c)
      if (!file || file.size === 0) {
        return c.json(NOT_A_PDF, 400)
      }
      if (file.size > MAX_PURCHASE_ORDER_BYTES) {
        return c.json(TOO_LARGE, 413)
      }
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (!looksLikePdf(bytes)) {
        return c.json(NOT_A_PDF, 400)
      }
      const result = await uploadPurchaseOrder(
        c.req.param('token'),
        { filename: file.name, bytes },
        selection,
      )
      return 'failure' in result
        ? purchaseOrderRefused(c, result)
        : c.json({ purchaseOrder: result })
    },
  )

  /*
    Stripe's own report that a session completed, for the payments the browser never reported —
    a tab closed the moment the form finished. Registered only with a signing secret to verify
    against: an unsigned webhook would let anyone claim anything.

    Always 200 once the signature checks out and the event is handled. Stripe retries a non-2xx,
    and an event this app has nothing to do with should not be retried for days; one this app
    failed to handle — a refund Stripe refused — should be, and is, by throwing.
  */
  const webhookSecret = installedPayments()?.stripe.webhookSecret
  if (webhookSecret) {
    app.post('/api/stripe/webhook', async (c) => {
      const event = await verifiedStripeEvent(c, webhookSecret)
      if (event instanceof Response) {
        return event
      }
      if (event.type === 'checkout.session.completed') {
        await recordPaidSession(event.data.object.id)
      }
      return c.json({ received: true })
    })
  }
}

/**
 * The delivery as Stripe signed it for the endpoint with this secret, or the 400 refusing it. For
 * every Stripe webhook route, the payouts' own included.
 */
export const verifiedStripeEvent = async (
  c: Context,
  secret: string,
): Promise<Stripe.Event | Response> => {
  const signature = c.req.header('stripe-signature')
  if (!signature) {
    return c.json({ error: 'missing_signature', message: 'No Stripe signature.' }, 400)
  }
  try {
    return constructWebhookEvent(await c.req.text(), signature, secret)
  } catch (err) {
    log.warn('Stripe webhook signature verification failed', failure(err))
    return c.json({ error: 'invalid_signature', message: 'Bad Stripe signature.' }, 400)
  }
}
