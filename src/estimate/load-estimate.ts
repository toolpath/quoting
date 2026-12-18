import { fetchPartEstimate, type EstimateStatePayload } from '../api'
import { bodyBlockOf, estimateResponseOf, toBaselineLines } from './adapter'
import { resolveEstimate } from './domain'
import { estimateStateFrom, pricingOf, settingsFromProfiles } from './profile-settings'
import type { EstimateSettings, ResolvedEstimate } from './types'

/**
 * One part's estimate, priced, from its id alone.
 *
 * For the places that need a part's numbers without being the part's page — the quote document
 * totalling every part, the parts list pricing its rows. It resolves through the same
 * `resolveEstimate` that page uses, so there is one implementation of what a part costs.
 */
export interface LoadedEstimate {
  payload: EstimateStatePayload
  settings: EstimateSettings
  estimate: ResolvedEstimate
}

/**
 * A payload the server has already sent, priced. Every write to a part's estimate answers with
 * one, so whatever made the write can re-price from it rather than reading the part again.
 */
export const resolvePayload = (payload: EstimateStatePayload): LoadedEstimate => {
  const state = estimateStateFrom(payload)
  const settings = settingsFromProfiles(pricingOf(payload))
  const response = estimateResponseOf(payload.baseline)
  const baseline = response
    ? toBaselineLines(response, settings, state.quantity, payload.sizeMm, bodyBlockOf(payload))
    : []
  return { payload, settings, estimate: resolveEstimate(baseline, state, settings) }
}

/** One part's estimate, as stored, priced. A part without times reads as unpriced. */
export const loadPartEstimate = async (partId: string): Promise<LoadedEstimate> =>
  resolvePayload(await fetchPartEstimate(partId))
