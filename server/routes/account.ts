import type { Hono } from 'hono'
import { getBusiness, getDefaultLeadTime, saveBusiness, saveDefaultLeadTime } from '../lib/business'
import { body, INVALID_LEAD_TIME, leadTimeFrom, workspaceGuard, text } from './http'

/** A two-letter country code, upper-cased, or null. Stripe refuses anything else. */
const country = (value: unknown): string | null => {
  const raw = text(value)?.toUpperCase() ?? null
  return raw && /^[A-Z]{2}$/.test(raw) ? raw : null
}

/** Three letters, upper-cased; anything else is not an ISO currency and falls back to USD. */
const currency = (value: unknown): string => {
  const raw = text(value)?.toUpperCase() ?? ''
  return /^[A-Z]{3}$/.test(raw) ? raw : 'USD'
}

/**
 * The account's settings: its business and the lead time new quotes start with. Deleting a
 * workspace is Toolpath's hosted app's alone.
 */
export const registerAccount = (app: Hono): void => {
  /** The business: its letterhead, and with payouts where it stands with its payment account. */
  app.get(
    '/api/account/business',
    workspaceGuard(async ({ workspace }, c) => {
      const business = await getBusiness(workspace.id)
      return business
        ? c.json(business)
        : c.json({ error: 'not_found', message: 'No such account.' }, 404)
    }),
  )

  /**
   * Save the business. With payouts this is also what opens its payment account, the first time a
   * country is given — Stripe needs one to open an account in, and will not move it afterwards.
   */
  app.put(
    '/api/account/business',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const result = await saveBusiness(workspace.id, {
        name: text(input.name),
        address: text(input.address),
        email: text(input.email),
        country: country(input.country),
        currency: currency(input.currency),
      })
      if (result === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such account.' }, 404)
      }
      if (result === 'country_fixed') {
        return c.json(
          {
            error: 'country_fixed',
            message: 'The country cannot change once a Stripe account has been opened in it.',
          },
          409,
        )
      }
      if ('failure' in result) {
        // 502: the refusal is Stripe's, and the sentence is Stripe's, for whoever runs the platform.
        return c.json({ error: 'stripe_refused', message: result.message }, 502)
      }
      return c.json(result)
    }),
  )

  /** The lead time and faster options every new quote starts with. */
  app.get(
    '/api/account/lead-time',
    workspaceGuard(async ({ workspace }, c) => {
      const leadTime = await getDefaultLeadTime(workspace.id)
      return leadTime === undefined
        ? c.json({ error: 'not_found', message: 'No such account.' }, 404)
        : c.json({ leadTime })
    }),
  )

  app.put(
    '/api/account/lead-time',
    workspaceGuard(async ({ workspace }, c) => {
      const leadTime = leadTimeFrom((await body(c)).leadTime)
      if (leadTime === 'invalid') {
        return c.json(INVALID_LEAD_TIME, 400)
      }
      if ((await saveDefaultLeadTime(workspace.id, leadTime)) === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such account.' }, 404)
      }
      return c.json({ leadTime })
    }),
  )
}
