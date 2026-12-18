/**
 * A part's options: the quantities it is offered at, its deliveries (the matrix columns) and the
 * quantity × delivery pairs a customer can buy. The stored shapes, and what each name means, are
 * `docs/specs/quote-options.md` § The stored shapes.
 */

/** `estimate_profiles.deliveries`: what Settings › Estimates holds for one profile. */
export interface ProfileDeliveries {
  /**
   * On: ticked options start every new part quoted with the profile, and every option is in the
   * quote's delivery checklist. Off: new parts start at Unspecified lead time and the checklist
   * offers only the built-ins, at their built-in values, and Custom. The options are kept.
   */
  useDefaults: boolean
  /** At most 8, at most 6 of them `onNewQuotes`. Names unique per profile, ignoring case. */
  options: Array<ProfileDelivery>
}

export interface ProfileDelivery {
  /** Opaque and never reused. Never a built-in's source. */
  id: string
  /** 1–120 characters, as an offer delivery's name. */
  name: string
  /** 1–365. */
  businessDays: number
  /** −100…1000. */
  markupPercent: number
  onNewQuotes: boolean
}

/** `assemblies.deliveryMode`: deliveries set once for every part, or on each part (D-30). */
export type DeliveryMode = 'assembly' | 'parts'

export const isDeliveryMode = (value: unknown): value is DeliveryMode =>
  value === 'assembly' || value === 'parts'

/** `part_estimates.offer`. Copied on revise. */
export interface PartOffer {
  version: 1
  /** Bumped by every save. A save names the one it edited; a mismatch is `offer_changed`. */
  revision: number
  /** The next id to hand out. Ids are never reused, so a stale pick can't name a new option. */
  nextId: number
  /** Sorted by quantity, distinct, 1–10 entries. */
  quantities: Array<OfferQuantity>
  /** The matrix columns, in checklist order. 1–6 entries, Unspecified included. */
  deliveries: Array<OfferDelivery>
  /** Only the offered quantity × delivery pairs. Removing one deletes it. */
  options: Array<OfferOption>
}

export interface OfferQuantity {
  /** `q<n>`. */
  id: string
  /** Pieces: a safe integer, 1 or more. */
  quantity: number
  /** 0–100. Always 0 at quantity 1. */
  discountPercent: number
  /**
   * In an assembly: the assembly quantity this row is for. Pieces start as it × the part's count;
   * a typed-over quantity keeps this field, and stays in that assembly option (D-26).
   */
  assemblyQuantity?: number
}

export interface OfferDelivery {
  /** `d<n>`. */
  id: string
  /** A built-in's source, 'unspecified', a profile delivery's id, or null for a custom one. */
  source: string | null
  /** 1–120 characters, shown to the customer as typed. Names may repeat. */
  name: string
}

/** The cost lines of an option that come from the part's estimate, in the order they are shown. */
export const COST_BUCKETS = ['material', 'machining', 'setup', 'other'] as const
export type CostBucket = (typeof COST_BUCKETS)[number]

export interface OfferOption {
  quantityId: string
  deliveryId: string
  /** 1–365; null only for Unspecified lead time. */
  businessDays: number | null
  /** −100…1000. Always 0 for Unspecified lead time. */
  markupPercent: number
  /** A typed Total, to the cent, above 0. Absent: calculated. */
  total?: number
  /** The calculated total when `total` was typed, so the page can flag it once that moves (D-22). */
  totalBasis?: number
  /** This option's NRE, 0 or more, typed over the part's (D-14). Absent: the part's. */
  nre?: number
  /**
   * This option's Material, Machining, Setup and Other, 0 or more, each typed over the estimate's
   * at this quantity (D-31). Absent: the estimate's.
   */
  material?: number
  machining?: number
  setup?: number
  other?: number
  /** Shown to the customer under this option. Plain text, trimmed, 1–280 characters. */
  note?: string
}

/** The fields of an option a person can type that mean "calculated" when absent. */
export type OptionalOptionField = 'total' | 'totalBasis' | 'nre' | 'note' | CostBucket

export const OFFER_LIMITS = {
  quantities: 10,
  deliveries: 6,
  nameLength: 120,
  noteLength: 280,
  businessDays: { min: 1, max: 365 },
  markupPercent: { min: -100, max: 1000 },
  discountPercent: { min: 0, max: 100 },
} as const

export const PROFILE_LIMITS = { options: 8, onNewQuotes: 6 } as const

export const UNSPECIFIED_SOURCE = 'unspecified'

/** Built in, not in any profile: a price with no turnaround promised (D-18). */
export const UNSPECIFIED = {
  source: UNSPECIFIED_SOURCE,
  name: 'Unspecified lead time',
  businessDays: null,
  markupPercent: 0,
} as const

export interface DeliveryDefault {
  businessDays: number | null
  markupPercent: number
}

export interface BuiltInDelivery extends DeliveryDefault {
  source: 'standard' | 'rush' | 'expedite'
  name: string
  businessDays: number
}

/**
 * Always in the delivery checklist, whatever the profile holds (D-23). These days apply, with no
 * markup, unless the profile's switch is on and it has a delivery of the same name: a markup only
 * ever comes from the shop's own profile.
 */
export const BUILT_IN_DELIVERIES: ReadonlyArray<BuiltInDelivery> = [
  { source: 'standard', name: 'Standard', businessDays: 15, markupPercent: 0 },
  { source: 'rush', name: 'Rush', businessDays: 10, markupPercent: 0 },
  { source: 'expedite', name: 'Expedite', businessDays: 5, markupPercent: 0 },
]

/** What "+ Custom" adds. A second is "Custom 2", and so on. */
export const CUSTOM_DEFAULT = { name: 'Custom', businessDays: 20, markupPercent: 0 } as const

/**
 * What a new estimate profile starts with, and what a quote with no profile uses: the switch off,
 * so quotes start at Unspecified lead time, with the built-ins kept for when it is switched on.
 */
export const DEFAULT_PROFILE_DELIVERIES: ProfileDeliveries = {
  useDefaults: false,
  options: [
    { id: 'p1', name: 'Standard', businessDays: 15, markupPercent: 0, onNewQuotes: true },
    { id: 'p2', name: 'Rush', businessDays: 10, markupPercent: 25, onNewQuotes: false },
    { id: 'p3', name: 'Expedite', businessDays: 5, markupPercent: 50, onNewQuotes: false },
  ],
}

/** An option's key: what a customer's pick and a payment line name. */
export const optionKey = (option: Pick<OfferOption, 'quantityId' | 'deliveryId'>): string =>
  `${option.quantityId}.${option.deliveryId}`

export const sameName = (left: string, right: string): boolean =>
  left.trim().toLowerCase() === right.trim().toLowerCase()

export const builtInBySource = (source: string | null): BuiltInDelivery | null =>
  BUILT_IN_DELIVERIES.find((builtIn) => builtIn.source === source) ?? null

export const builtInByName = (name: string): BuiltInDelivery | null =>
  BUILT_IN_DELIVERIES.find((builtIn) => sameName(builtIn.name, name)) ?? null

export const isUnspecified = (delivery: Pick<OfferDelivery, 'source'>): boolean =>
  delivery.source === UNSPECIFIED_SOURCE

/** Typed on the quote, with no profile or built-in behind it, so its name is editable. */
export const isCustom = (delivery: Pick<OfferDelivery, 'source'>): boolean =>
  delivery.source === null

/** Whether every option is at Unspecified lead time: the plain table rather than the matrix. */
export const onlyUnspecified = (offer: PartOffer): boolean =>
  offer.deliveries.length > 0 && offer.deliveries.every(isUnspecified)

/**
 * What stands for one delivery on every part of an assembly. Ids are shared in whole-assembly
 * mode, but two parts quoted at different profiles can start with the same id on different
 * deliveries, so a built-in or profile delivery is known by its source and only a custom one by id.
 */
export const deliveryIdentity = (delivery: OfferDelivery): string =>
  delivery.source ?? `custom:${delivery.id}`

export const clamp = (value: number, range: { min: number; max: number }): number =>
  Math.min(range.max, Math.max(range.min, value))

/** An option with some typed fields dropped, so that absent means calculated. */
export const withoutFields = (
  option: OfferOption,
  ...fields: Array<OptionalOptionField>
): OfferOption => {
  const next = { ...option }
  for (const field of fields) {
    Reflect.deleteProperty(next, field)
  }
  return next
}

/** The number in an id such as `q3` or `d12`, or 0 for anything else. */
export const idNumber = (id: string): number => {
  const match = /^[qd](\d+)$/.exec(id)
  return match ? Number(match[1]) : 0
}

export const quantityId = (n: number): string => `q${n}`
export const deliveryId = (n: number): string => `d${n}`

/** A lookup of an offer's options by key, built once for a render or a rule. */
export const optionsByKey = (offer: PartOffer): Map<string, OfferOption> =>
  new Map(offer.options.map((option) => [optionKey(option), option]))

export const deliveriesById = (offer: PartOffer): Map<string, OfferDelivery> =>
  new Map(offer.deliveries.map((delivery) => [delivery.id, delivery]))

export const quantitiesById = (offer: PartOffer): Map<string, OfferQuantity> =>
  new Map(offer.quantities.map((quantity) => [quantity.id, quantity]))
