import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context } from 'hono'
import { hasName } from '../../src/common/customer-name'
import { signInKind } from '../auth'
import { WRONG_ADDRESS } from '../auth/authenticators'
import { MAX_MARKUP_PERCENT, toLeadTime, type LeadTime } from '../../src/quotes/lead-time'
import { workspaceForRequest, type RequestWorkspace } from '../lib/authorize'
import { UploadError } from '../lib/engine'
import { UUID } from '../lib/uuid'
import { isObject } from '../../src/common/is-record'
import { ForeignKey, KeyRejected, VerificationUnavailable, type KeyStatus } from '../lib/verify-key'
import type { CustomerFields, NewQuote } from '../lib/quote-writes'

/**
 * The pieces every route in this API needs: who is asking, and what they sent.
 *
 * Shared rather than repeated so that "resolve the workspace first" is one decision in one place. A
 * handler cannot reach a query without going through {@link workspaceGuard}, which is what keeps a
 * request from naming a row without also naming who is entitled to it.
 */

/** Trimmed, with empty treated as absent — a cleared form field means "no value", not `""`. */
export const text = (value: unknown): string | null => {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed === '' ? null : trimmed
}

/** A finite number, or null. Rejects `NaN`, `Infinity`, and the empty string `Number` calls zero. */
export const number = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (trimmed === '') {
    return null
  }
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

export const date = (value: unknown): Date | null => {
  const raw = text(value)
  if (raw === null) {
    return null
  }
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/**
 * The id that names nothing.
 *
 * Every id in this schema is a `uuid` column filled by `gen_random_uuid()`, which sets the version
 * and variant bits — so the nil uuid is a value no row can ever hold. Querying for it is a lookup
 * that is certain to find nothing, which is what a request naming something that is not an id
 * deserves.
 */
const NO_SUCH_ID = '00000000-0000-0000-0000-000000000000'

export { UUID }

/** The value, or undefined when it is missing or empty. */
const nonEmpty = (value: string | undefined): string | undefined =>
  value === '' ? undefined : value

/** A form field holding JSON, parsed — or null when it is missing or not JSON. */
export const jsonField = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return null
  }
  try {
    return JSON.parse(value) as unknown
  } catch (_error) {
    return null
  }
}

/** A customer's fields from a body, each trimmed and empty as absent. */
export const customerFrom = (input: Record<string, unknown>): CustomerFields => ({
  firstName: text(input.firstName),
  lastName: text(input.lastName),
  companyName: text(input.companyName),
  email: text(input.email),
  phone: text(input.phone),
  address: text(input.address),
})

/**
 * Who a new quote is for, from a body: a customer on file by id, or the fields to make one, which
 * must name somebody. Null when it gives neither.
 */
export const quoteCustomerFrom = (
  input: Record<string, unknown>,
): Pick<NewQuote, 'customerId' | 'customer'> | null => {
  const customerId = bodyId(input.customerId)
  if (customerId) {
    return { customerId }
  }
  const customer = customerFrom(input)
  return hasName(customer) ? { customer } : null
}

/** A reference is unique per workspace, so a clash is the shop's to fix where they typed it. */
export const duplicateReference = (reference: string | null) =>
  ({
    error: 'duplicate_reference',
    message: `Another quote already uses the ID “${String(reference)}”. Choose a different one.`,
  }) as const

/**
 * A lead time from a body: the offer, an explicit null to quote none, or `'invalid'` for one that
 * does not hold together or is missing — which is answered, not stored as none, because a body
 * without the field is a mistake and must not wipe the offer.
 */
export const leadTimeFrom = (value: unknown): LeadTime | null | 'invalid' => {
  if (value === null) {
    return null
  }
  return toLeadTime(value) ?? 'invalid'
}

/** Why a lead time was refused, in words the dialog can show. */
export const INVALID_LEAD_TIME = {
  error: 'invalid_lead_time',
  message: `Lead times are whole business days. Each faster option must be faster than the standard lead time and different from the others, with a markup from 0 to ${MAX_MARKUP_PERCENT}%.`,
} as const

/** An id from a body, or null when it is missing or not one — never a malformed uuid to Postgres. */
export const bodyId = (value: unknown): string | null => {
  const given = text(value)
  return given && UUID.test(given) ? given : null
}

/**
 * The `:id` from the path, or an id that matches nothing when it is not one.
 *
 * `/quotes/garbage` is a page that does not exist, and it has to answer like one. Passed through,
 * it reaches a `uuid` column, and Postgres does not answer "no rows" to a malformed uuid — it
 * raises `invalid input syntax`, which leaves the route as an unhandled 500 and the browser
 * showing "Something went wrong" for what is only a mistyped link.
 *
 * Substituted here rather than checked in each route, so every lookup keeps its own 404 and its
 * own sentence: a nonsense id and an id belonging to another organization then answer the same
 * way, which is also what keeps ids from being a way to learn what other organizations have.
 */
/**
 * A part that is not this workspace's, or whose revision is locked, as every part route answers it.
 */
export const partFailure = (c: Context, failure: 'not_found' | 'locked') =>
  failure === 'locked'
    ? c.json(
        {
          error: 'revision_locked',
          message: 'This revision is locked. Create a new revision to change it.',
        },
        409,
      )
    : c.json({ error: 'not_found', message: 'No such part.' }, 404)

/**
 * A read Toolpath refused, as every route answers it: asked to wait, 429 `throttled` with how long;
 * anything else, 502 with the route's own words for what could not be read.
 */
export const toolpathRefusal = (
  c: Context,
  error: unknown,
  unavailable: { error: string; message: string },
) =>
  error instanceof UploadError && error.status === 429
    ? c.json(
        { error: 'throttled', message: 'Toolpath asked us to wait.', retryAfter: error.retryAfter },
        429,
      )
    : c.json(unavailable, 502)

/** What each stage gate says when a write comes from the wrong stage (`parts.stage`). */
export const STAGE_REFUSALS = {
  not_in_plan:
    'This part has moved on from Plan Part. Move it back to Plan Part to change its plan.',
  not_in_estimate:
    'This part isn’t in Estimate. Move it to Estimate to change or approve its estimate.',
} as const

/** A write refused by its stage gate: 409, with what to do about it. */
export const stageRefusal = (c: Context, failure: keyof typeof STAGE_REFUSALS) =>
  c.json({ error: failure, message: STAGE_REFUSALS[failure] }, 409)

export const pathId = (c: Context): string => {
  const id = c.req.param('id') ?? ''
  return UUID.test(id) ? id : NO_SUCH_ID
}

export const body = async (c: Context): Promise<Record<string, unknown>> => {
  try {
    const parsed: unknown = await c.req.json()
    return isObject(parsed) ? parsed : {}
  } catch (_error) {
    return {}
  }
}

/** Toolpath could not check a key: 503, so the key is kept and the request tried again. */
export const VERIFICATION_UNAVAILABLE = {
  error: 'verification_unavailable',
  message: 'Could not reach Toolpath. Try again in a moment.',
} as const

const KEY_REJECTED: Record<KeyStatus, string> = {
  active: 'This key is active.',
  revoked: 'This API key has been revoked. Create a new one in the Toolpath portal.',
  expired: 'This API key has expired. Create a new one in the Toolpath portal.',
  invalid: 'That API key was not recognized. Check it and try again.',
}

/** A working key of another organization than the one this deployment serves. */
export const FOREIGN_KEY = {
  error: 'forbidden',
  message: 'This API key belongs to another organization than the one this app serves.',
} as const

/**
 * A key Toolpath rejected, as every route answers it (401): a sign-in and a data request alike, so
 * the browser drops the key and its sign-in form says why.
 */
export const keyRejection = (status: KeyStatus) => ({
  error: 'invalid_api_key',
  status,
  message: KEY_REJECTED[status],
})

/**
 * The request's workspace, or the answer to give instead: 401 `unauthorized` for a request with no
 * key, 401 {@link keyRejection} for a key Toolpath rejects, 403 {@link FOREIGN_KEY} for another
 * organization's key, 503 where Toolpath could not check it.
 */
export const authorizeRequest = async (
  c: Context,
  /** What a request with no key is told, made only if it is: read from how the app signs in. */
  unauthorized: { error: string; message: string } | (() => { error: string; message: string }),
): Promise<RequestWorkspace | Response> => {
  try {
    return (
      (await workspaceForRequest(c)) ??
      c.json(typeof unauthorized === 'function' ? unauthorized() : unauthorized, 401)
    )
  } catch (error) {
    if (error instanceof KeyRejected) {
      return c.json(keyRejection(error.status), 401)
    }
    if (error instanceof VerificationUnavailable) {
      return c.json(VERIFICATION_UNAVAILABLE, 503)
    }
    if (error instanceof ForeignKey) {
      return c.json(FOREIGN_KEY, 403)
    }
    throw error
  }
}

/**
 * Resolve the workspace or answer 401 (503 while Toolpath cannot check the key), so no handler can
 * forget the scope its query needs.
 *
 * A missing or rejected key is 401; a row belonging to someone else is 404 — the same answer as one
 * that does not exist, which is what keeps ids from being a way to learn what other organizations
 * have.
 */
export const workspaceGuard =
  (handler: (auth: RequestWorkspace, c: Context) => Promise<Response>) =>
  async (c: Context): Promise<Response> => {
    // Where nobody signs in, a refusal is of the address the request came to, not of a sign-in.
    const auth = await authorizeRequest(c, () =>
      signInKind() === 'none'
        ? WRONG_ADDRESS
        : { error: 'unauthorized', message: 'Sign in to see your quotes.' },
    )
    return auth instanceof Response ? auth : handler(auth, c)
  }

/**
 * The client: the address the nearest proxy saw, the last `X-Forwarded-For` entry, which a client
 * cannot write; without a proxy, the connection's own.
 */
export const clientOf = (c: Context): string =>
  nonEmpty(c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) ??
  nonEmpty(getConnInfo(c).remote.address) ??
  'unknown'

/**
 * Where this app is reachable, from the request: for the URL Stripe returns a customer to, and an
 * import's links where no `APP_URL` is set.
 *
 * Behind a proxy the request's own URL is the internal one, so the forwarded headers win where a
 * proxy set them. Only the customer's own browser is sent to this address, so a forged header
 * sends its forger back to a page of their choosing and nobody else anywhere.
 */
export const requestOrigin = (c: Context): string => {
  const url = new URL(c.req.url)
  const proto =
    nonEmpty(c.req.header('x-forwarded-proto')?.split(',')[0]!.trim()) ?? url.protocol.slice(0, -1)
  const host =
    nonEmpty(c.req.header('x-forwarded-host')?.split(',')[0]!.trim()) ??
    nonEmpty(c.req.header('host')) ??
    url.host
  return `${proto}://${host}`
}
