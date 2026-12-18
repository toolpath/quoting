import type { Context, Hono } from 'hono'
import { isDeliveryMode, isRecord, OFFER_LIMITS } from '../../src/quotes/offer'
import {
  saveAssemblyOffers,
  savePartOffer,
  type OfferRefusal,
  type OfferWrite,
} from '../lib/part-offers'
import { body, workspaceGuard, partFailure, pathId, UUID } from './http'

/** One part's write from a body: its offer, and the stored revision it was edited from. */
const offerWriteFrom = (value: unknown): OfferWrite | null =>
  isRecord(value) ? { offer: value.offer, basedOn: value.basedOn } : null

/**
 * An assembly's writes from a body, keyed by part id, or null where one is not a write or its key
 * is not an id: a malformed uuid never reaches Postgres.
 */
const offerWritesFrom = (value: unknown): Map<string, OfferWrite> | null => {
  if (!isRecord(value)) {
    return null
  }
  const writes = new Map<string, OfferWrite>()
  for (const [partId, entry] of Object.entries(value)) {
    const write = offerWriteFrom(entry)
    if (!write || !UUID.test(partId)) {
      return null
    }
    writes.set(partId, write)
  }
  return writes
}

const invalidOffer = (c: Context): Response =>
  c.json(
    {
      error: 'invalid_offer',
      message: `These options can't be saved. A part offers up to ${OFFER_LIMITS.quantities} quantities and ${OFFER_LIMITS.deliveries} deliveries, each delivery from its own estimate profile.`,
    },
    400,
  )

const offerRefusal = (c: Context, refusal: OfferRefusal): Response => {
  switch (refusal) {
    case 'not_found':
    case 'locked':
      return partFailure(c, refusal)
    case 'not_made':
      return c.json(
        {
          error: 'not_made',
          message: 'This part is not made in its assembly, so it has no options to save.',
        },
        409,
      )
    case 'offer_changed':
      return c.json(
        {
          error: 'offer_changed',
          message: 'These options were changed in another window. Reload to see them.',
        },
        409,
      )
    case 'invalid_offer':
      return invalidOffer(c)
  }
}

/**
 * A part's options (`docs/specs/quote-options.md`): its quantities, deliveries and the pairs it
 * offers, saved whole. Allowed at any stage on an open revision; keeps the approval and never
 * unsends.
 */
export const registerOffers = (app: Hono): void => {
  /**
   * Save one part's options, `{ offer, basedOn }`: `basedOn` is the stored offer's `revision`, or
   * null where none was stored. Answers `{ offer }` as stored. Refused 400 `invalid_offer`, 409
   * `offer_changed`, `not_made` or `revision_locked`, 404 `not_found`.
   */
  app.put(
    '/api/parts/:id/offer',
    workspaceGuard(async ({ workspace }, c) => {
      const write = offerWriteFrom(await body(c))
      if (!write) {
        return invalidOffer(c)
      }
      const saved = await savePartOffer(workspace.id, pathId(c), write)
      return typeof saved === 'string' ? offerRefusal(c, saved) : c.json(saved)
    }),
  )

  /**
   * Save several parts of one assembly and where its deliveries are set, `{ deliveryMode?, offers:
   * { [partId]: { offer, basedOn } } }`, all or nothing. Answers `{ deliveryMode, offers }` as
   * stored. Refused as one part's save is, and 400 `invalid_delivery_mode`.
   */
  app.put(
    '/api/assemblies/:id/offers',
    workspaceGuard(async ({ workspace }, c) => {
      const { deliveryMode, offers } = await body(c)
      if (deliveryMode !== undefined && !isDeliveryMode(deliveryMode)) {
        return c.json(
          {
            error: 'invalid_delivery_mode',
            message: 'Deliveries are set for the whole assembly or on each part.',
          },
          400,
        )
      }
      const writes = offerWritesFrom(offers)
      if (!writes) {
        return invalidOffer(c)
      }
      const saved = await saveAssemblyOffers(workspace.id, pathId(c), {
        ...(deliveryMode === undefined ? {} : { deliveryMode }),
        offers: writes,
      })
      if (saved === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such assembly.' }, 404)
      }
      return typeof saved === 'string' ? offerRefusal(c, saved) : c.json(saved)
    }),
  )
}
