import { countPerAssembly, documentName, isSinglePart, piecesOf } from '@toolpath/quoting'
import { bodyBlockOf, estimateResponseOf } from '../../src/estimate/adapter'
import {
  estimateStateFrom,
  settingsFromProfiles,
  type PartPricing,
} from '../../src/estimate/profile-settings'
import {
  DEFAULT_PROFILE_DELIVERIES,
  offerOf,
  priceOption,
  type CustomerAssembly,
  type CustomerPart,
  type OptionCosts,
} from '../../src/quotes/offer'
import { optionCostsFor, type LineSource } from '../../src/quotes/quote-lines'
import type { Part } from '../data/entities/part'
import type { PartEstimate } from '../data/entities/part-estimate'
import { sizeOf } from './part-estimates'
import { stockBodySizeOf, type Shaped } from './stock-body-size'

/*
  A revision's assemblies as the customer is offered them, priced from the estimates and offers as
  stored. Checkout (`priceRevision`) and the documents (`buildQuotePresentation`) both build them
  here, so an option reads one total on the pay page, the PDF, the email and the charge.
*/

/** What pricing a revision's parts reads, loaded once for all of them. */
export interface OfferSources {
  estimates: ReadonlyMap<string, PartEstimate>
  pricings: ReadonlyMap<string, PartPricing>
  /** The parts a stock body's size is read off (`stockBodyParts`). */
  shapes: ReadonlyArray<Shaped>
}

/** A part's option total, as the quote page prices it: the one estimate scaled to the option. */
const totalOf =
  (costs: OptionCosts): CustomerPart['totalOf'] =>
  (option, quantity) =>
    priceOption(costs, quantity.quantity, quantity.discountPercent, option).total

/**
 * The pricing of a part taken off its assembly after the revision's pricing was loaded: the
 * defaults. Only totals are read here, so its currency is never shown.
 */
const NO_PRICING: PartPricing = { estimate: null, material: null, machine: null, currency: '' }

/**
 * A part made with every option of its offer priced. It is estimated once, at its pieces, the way
 * its page does (`optionCostsFor`, fed the same baseline, patches and profiles), and each option
 * scales that estimate; a part whose options were never saved offers its starting ones. The
 * caller has checked that the part has its machining times.
 */
const customerPartOf = (part: Part, single: boolean, sources: OfferSources): CustomerPart => {
  const estimate = sources.estimates.get(part.id)
  const pricing = sources.pricings.get(part.id)
  if (estimate === undefined) {
    throw new Error('A part was offered without its estimate loaded')
  }
  const pieces = piecesOf(part.assembly.quantity, part)
  const source: LineSource = {
    response: estimateResponseOf(estimate.baseline),
    settings: settingsFromProfiles({
      ...(pricing ?? NO_PRICING),
      defaultLineItems: estimate.defaultLineItems,
      feedOverride: estimate.feedOverride == null ? null : Number(estimate.feedOverride),
    }),
    sizeMm: sizeOf(part),
    body: bodyBlockOf({
      stock: { policy: part.machiningStock },
      stockBodySizeMm: stockBodySizeOf(part, sources.shapes),
    }),
    state: estimateStateFrom({
      quantity: pieces,
      patches: estimate.patches,
      userLines: estimate.userLines,
    }),
  }
  const count = countPerAssembly(part)
  return {
    partId: part.id,
    name: part.name,
    count,
    offer: offerOf(estimate.offer, {
      assemblyQuantity: part.assembly.quantity,
      count,
      inAssembly: !single,
      profile: pricing?.estimate?.deliveries ?? DEFAULT_PROFILE_DELIVERIES,
    }),
    totalOf: totalOf(optionCostsFor(source, pieces)),
  }
}

/** One assembly's parts made, loaded with their assembly, as the line the customer chooses on. */
export const customerAssemblyOf = (
  made: ReadonlyArray<Part>,
  sources: OfferSources,
): CustomerAssembly => {
  const counted = made.map((part) => ({ count: countPerAssembly(part) }))
  const single = isSinglePart(counted)
  const [firstPart] = made
  if (firstPart === undefined) {
    throw new Error('An assembly line needs at least one part')
  }
  const { assembly, assemblyId } = firstPart
  return {
    id: assemblyId,
    name: documentName(
      made.map((part) => ({
        name: part.name,
        assemblyName: assembly.name,
        count: countPerAssembly(part),
      })),
    ),
    single,
    deliveryMode: assembly.deliveryMode,
    parts: made.map((part) => customerPartOf(part, single, sources)),
  }
}
