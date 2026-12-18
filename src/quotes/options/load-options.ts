import { documentName, isSinglePart, partsByAssembly } from '@toolpath/quoting'
import type { PartSummary } from '../../api'
import type { LoadedEstimate } from '../../estimate/load-estimate'
import { lineSourceFrom, optionCostsFor } from '../quote-lines'
import { pricedPartOf } from '../quote-presentation'
import {
  offerFromPayload,
  profileDeliveriesOf,
  profileNameOf,
  type OptionsAssembly,
  type OptionsPart,
} from './options-view'

/**
 * The parts list as the quote page loads it: the assemblies in Quote with each part's stored
 * offer (or its starting one) and its estimate as scalable costs, then the ones set to No quote.
 */

/** Its machined share where the plan leaves faces unmachined: the price leaves that work out. */
const notMachinedOf = (part: PartSummary): OptionsPart['notMachined'] =>
  part.dfm && part.dfm.machined !== null && part.dfm.unmachinedFaces > 0
    ? { share: part.dfm.machined, gaps: part.dfm.unmachinedFaces }
    : null

const optionsPartOf = (
  part: PartSummary,
  loaded: LoadedEstimate,
  inAssembly: boolean,
): OptionsPart => {
  const { payload, settings } = loaded
  return {
    partId: part.id,
    name: part.name,
    count: part.count,
    profile: profileDeliveriesOf(payload),
    profileName: profileNameOf(payload),
    // Priced once, at the pieces its Estimate page prices: every option scales this (D-32).
    costs: pricedPartOf(part, loaded)
      ? optionCostsFor(lineSourceFrom(payload, settings), payload.quantity)
      : null,
    offer: offerFromPayload(payload, inAssembly),
    basedOn: payload.offer?.revision ?? null,
    notMachined: notMachinedOf(part),
  }
}

export const quotedAssemblies = (
  inQuote: ReadonlyArray<PartSummary>,
  estimates: ReadonlyMap<string, LoadedEstimate>,
): Array<OptionsAssembly> =>
  partsByAssembly(inQuote).flatMap((made) => {
    const single = isSinglePart(made)
    const parts = made.flatMap((part) => {
      const loaded = estimates.get(part.id)
      return loaded ? [optionsPartOf(part, loaded, !single)] : []
    })
    // `partsByAssembly` makes no empty group.
    const first = made[0]!
    return parts.length === made.length
      ? [
          {
            id: first.assemblyId,
            name: documentName(made),
            single,
            noQuote: false,
            deliveryMode: estimates.get(first.id)?.payload.deliveryMode ?? null,
            parts,
          },
        ]
      : []
  })

/** The assemblies set to No quote: listed by name, with nothing offered. */
export const noQuoteAssemblies = (parts: ReadonlyArray<PartSummary>): Array<OptionsAssembly> =>
  partsByAssembly(parts.filter((part) => part.noQuote && part.count > 0)).map((made) => ({
    id: made[0]!.assemblyId,
    name: documentName(made),
    single: true,
    noQuote: true,
    deliveryMode: null,
    parts: [],
  }))
