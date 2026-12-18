import { countPerAssembly, isSinglePart } from '@toolpath/quoting'
import { In, type EntityManager } from 'typeorm'
import {
  DEFAULT_PROFILE_DELIVERIES,
  normalizeOffer,
  offerOf,
  parseOffer,
  reusesRetiredId,
  sourceAllowed,
  type DeliveryMode,
  type PartOffer,
  type ProfileDeliveries,
  type StartingPart,
} from '../../src/quotes/offer'
import { getDb } from '../data/db'
import { Assembly } from '../data/entities/assembly'
import { EstimateProfile } from '../data/entities/estimate-profile'
import { Part } from '../data/entities/part'
import { PartEstimate } from '../data/entities/part-estimate'
import { QuoteRevision } from '../data/entities/quote-revision'
import { findWorkspaceAssembly, findWorkspacePart } from './workspace-records'
import { holdRevision } from './revision-holds'

/*
  Saving a part's options (`docs/specs/quote-options.md`). The offer is one document, replaced
  whole: the page sends what `normalizeOffer` made and the revision it was edited from, and the
  server checks and normalizes it again before it stores it. A save is allowed at any stage, keeps
  the approval, and never unsends: the options are what is offered, not what is estimated.
*/

/** One part's offer as a request sent it, with the stored revision it was edited from. */
export interface OfferWrite {
  offer: unknown
  /** The stored offer's `revision`, or null where the part had none stored. */
  basedOn: unknown
}

/**
 * Why a save was refused. `not_made`: the part is counted 0 or not marked, so it offers nothing.
 * `offer_changed`: another window saved the part first. `invalid_offer`: out of range, an id the
 * part retired, or a delivery added from a profile the part is not quoted at.
 */
export type OfferRefusal = 'not_found' | 'locked' | 'not_made' | 'offer_changed' | 'invalid_offer'

/** The columns a part's count and profile are read from: never its plan or its pipeline. */
const PART_COLUMNS = {
  id: true,
  estimateProfileId: true,
  shapeCount: true,
  stockBodiesTaken: true,
  countOverride: true,
  unmarked: true,
} as const

type OfferPart = Pick<Part, keyof typeof PART_COLUMNS>

const isMade = (part: OfferPart): boolean => countPerAssembly(part) > 0

/** A delivery kept from the offer before keeps its place; any other is one this save adds. */
const addsOnlyAllowedDeliveries = (
  next: PartOffer,
  previous: PartOffer,
  profile: ProfileDeliveries,
): boolean => {
  const kept = new Map(previous.deliveries.map((delivery) => [delivery.id, delivery.source]))
  return next.deliveries.every(
    (delivery) =>
      kept.get(delivery.id) === delivery.source || sourceAllowed(delivery.source, profile),
  )
}

/** The offer to store for one part, or why its save is refused. */
const nextOffer = (
  write: OfferWrite,
  stored: PartOffer | null,
  starting: StartingPart,
): PartOffer | OfferRefusal => {
  if ((write.basedOn ?? null) !== (stored?.revision ?? null)) {
    return 'offer_changed'
  }
  const previous = offerOf(stored, starting)
  const parsed = parseOffer(write.offer)
  const valid =
    parsed !== null &&
    !reusesRetiredId(parsed, previous) &&
    addsOnlyAllowedDeliveries(parsed, previous, starting.profile)
  if (!valid) {
    return 'invalid_offer'
  }
  return { ...normalizeOffer(parsed, previous), revision: previous.revision + 1 }
}

const storedOffers = async (
  manager: EntityManager,
  partIds: Array<string>,
): Promise<Map<string, PartOffer | null>> => {
  const estimates = await manager.find(PartEstimate, {
    select: { partId: true, offer: true },
    where: { partId: In(partIds) },
  })
  return new Map(estimates.map((estimate) => [estimate.partId, estimate.offer]))
}

/**
 * Each part's profile deliveries: its own profile's, else its revision's, else the defaults. Read
 * in one query, and only from the workspace's profiles.
 */
const profileDeliveriesOf = async (
  manager: EntityManager,
  workspaceId: string,
  revisionId: string,
  parts: Array<OfferPart>,
): Promise<(part: OfferPart) => ProfileDeliveries> => {
  const revision = await manager.findOne(QuoteRevision, {
    select: { id: true, estimateProfileId: true },
    where: { id: revisionId },
  })
  const profileIdOf = (part: OfferPart) =>
    part.estimateProfileId ?? revision?.estimateProfileId ?? null
  const ids = [...new Set(parts.map(profileIdOf).filter((id): id is string => id !== null))]
  const profiles =
    ids.length > 0
      ? await manager.find(EstimateProfile, {
          select: { id: true, deliveries: true },
          where: { id: In(ids), workspaceId },
        })
      : []
  const deliveries = new Map(profiles.map((profile) => [profile.id, profile.deliveries]))
  return (part) => deliveries.get(profileIdOf(part) ?? '') ?? DEFAULT_PROFILE_DELIVERIES
}

/**
 * Check every write against the assembly's parts and store them in one statement. Nothing is
 * written unless every part's offer is accepted, so a refusal leaves the assembly as it was.
 */
const storeOffers = async (
  manager: EntityManager,
  workspaceId: string,
  assembly: Pick<Assembly, 'id' | 'revisionId' | 'quantity'>,
  writes: ReadonlyMap<string, OfferWrite>,
): Promise<Record<string, PartOffer> | OfferRefusal> => {
  const parts: Array<OfferPart> = await manager.find(Part, {
    select: PART_COLUMNS,
    where: { assemblyId: assembly.id },
  })
  const targets = parts.filter((part) => writes.has(part.id))
  if (targets.length !== writes.size) {
    return 'not_found'
  }
  if (!targets.every(isMade)) {
    return 'not_made'
  }
  if (targets.length === 0) {
    return {}
  }
  const stored = await storedOffers(
    manager,
    targets.map((part) => part.id),
  )
  const deliveriesOf = await profileDeliveriesOf(manager, workspaceId, assembly.revisionId, targets)
  const made = parts.filter(isMade).map((part) => ({ count: countPerAssembly(part) }))
  const inAssembly = !isSinglePart(made)
  const offers: Record<string, PartOffer> = {}
  for (const part of targets) {
    const write = writes.get(part.id)
    if (write === undefined) {
      return 'not_found'
    }
    const offer = nextOffer(write, stored.get(part.id) ?? null, {
      assemblyQuantity: assembly.quantity,
      count: countPerAssembly(part),
      inAssembly,
      profile: deliveriesOf(part),
    })
    if (typeof offer === 'string') {
      return offer
    }
    offers[part.id] = offer
  }
  // One statement: a part with no estimate row yet gets one, holding its offer alone.
  await manager.upsert(
    PartEstimate,
    Object.entries(offers).map(([partId, offer]) => ({ partId, offer })),
    ['partId'],
  )
  return offers
}

/** Save one part's options. Answers the offer as stored. */
export const savePartOffer = async (
  workspaceId: string,
  partId: string,
  write: OfferWrite,
): Promise<{ offer: PartOffer } | OfferRefusal> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  const db = await getDb()
  return db.transaction(async (manager) => {
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return 'locked'
    }
    const assembly = await manager.findOne(Assembly, {
      select: { id: true, revisionId: true, quantity: true },
      where: { id: part.assemblyId },
    })
    if (!assembly) {
      return 'not_found'
    }
    const offers = await storeOffers(manager, workspaceId, assembly, new Map([[partId, write]]))
    // `storeOffers` answers an offer for each part written, or refuses.
    return typeof offers === 'string' ? offers : { offer: offers[partId]! }
  })
}

/** What an assembly's save carries: where its deliveries are set, and its parts' offers. */
export interface AssemblyOffersWrite {
  deliveryMode?: DeliveryMode
  offers: ReadonlyMap<string, OfferWrite>
}

/**
 * Save several parts of one assembly, and its delivery mode, in one transaction: all of it, or
 * none. Every part must be the assembly's. Answers the mode and the offers as stored.
 */
export const saveAssemblyOffers = async (
  workspaceId: string,
  assemblyId: string,
  write: AssemblyOffersWrite,
): Promise<
  { deliveryMode: DeliveryMode | null; offers: Record<string, PartOffer> } | OfferRefusal
> => {
  const found = await findWorkspaceAssembly(workspaceId, assemblyId)
  if (!found) {
    return 'not_found'
  }
  const db = await getDb()
  return db.transaction(async (manager) => {
    if ((await holdRevision(manager, found.revisionId)) !== 'open') {
      return 'locked'
    }
    const assembly = await manager.findOne(Assembly, {
      select: { id: true, revisionId: true, quantity: true, deliveryMode: true },
      where: { id: assemblyId },
    })
    if (!assembly) {
      return 'not_found'
    }
    // The offers first: they write nothing when refused, so the mode is never saved alone.
    const offers = await storeOffers(manager, workspaceId, assembly, write.offers)
    if (typeof offers === 'string') {
      return offers
    }
    const deliveryMode = write.deliveryMode ?? assembly.deliveryMode
    if (deliveryMode !== assembly.deliveryMode) {
      await manager.update(Assembly, { id: assemblyId }, { deliveryMode })
    }
    return { deliveryMode, offers }
  })
}
