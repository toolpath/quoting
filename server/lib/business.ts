import { getDb } from '../data/db'
import { Workspace } from '../data/entities/workspace'
import { toLeadTime, type LeadTime } from '../../src/quotes/lead-time'
import type { PayoutsStatus, StripeRefusal } from './payouts'
import { installedPayouts } from './stripe'

/**
 * The business behind a workspace: its letterhead, and — with payouts — the account it is paid
 * into.
 *
 * One record for both because they are one fact. The name and address a business types here head
 * every quote it sends, and they are what its payment account is opened with; entering them twice
 * would only give the two places a way to disagree.
 */

/** What the business form edits. */
export interface BusinessInfo {
  name: string | null
  address: string | null
  email: string | null
  /** ISO 3166-1 alpha-2. Fixed once an account has been opened in it (`countryFixed`). */
  country: string | null
  /** ISO 4217 — the one currency every price the account quotes is in. */
  currency: string
}

/** The business form: the letterhead, and the payments section beside it. */
export interface BusinessStatus extends BusinessInfo {
  /** Whether the country can no longer change, because an account was opened in it. */
  countryFixed: boolean
  /**
   * Where the business stands with the account it is paid into, as the payouts report it. Null
   * without payouts: the deployment's own Stripe keys take the money, and there is nothing to set
   * up.
   */
  payouts: PayoutsStatus | null
}

const info = (workspace: Workspace): BusinessInfo => ({
  name: workspace.fromName,
  address: workspace.fromAddress,
  email: workspace.businessEmail,
  country: workspace.country,
  currency: workspace.currency,
})

const statusOf = async (workspace: Workspace): Promise<BusinessStatus> => {
  const payouts = installedPayouts()
  return {
    ...info(workspace),
    countryFixed: (await payouts?.countryFixed(workspace.id)) ?? false,
    payouts: payouts ? await payouts.businessStatus(workspace.id) : null,
  }
}

export const getBusiness = async (workspaceId: string): Promise<BusinessStatus | null> => {
  await getDb()
  const workspace = await Workspace.findOne({ where: { id: workspaceId } })
  return workspace ? statusOf(workspace) : null
}

/**
 * Save the business, and with payouts open or update the account it is paid into.
 *
 * The letterhead is saved before the payouts are told, so a payment provider that refuses or
 * fails never loses an address edit.
 */
export const saveBusiness = async (
  workspaceId: string,
  input: BusinessInfo,
): Promise<BusinessStatus | 'not_found' | 'country_fixed' | StripeRefusal> => {
  await getDb()
  const workspace = await Workspace.findOne({ where: { id: workspaceId } })
  if (!workspace) {
    return 'not_found'
  }
  const payouts = installedPayouts()
  if (input.country !== workspace.country && (await payouts?.countryFixed(workspace.id))) {
    return 'country_fixed'
  }
  workspace.fromName = input.name
  workspace.fromAddress = input.address
  workspace.businessEmail = input.email
  workspace.country = input.country
  workspace.currency = input.currency
  await workspace.save()

  const refusal = await payouts?.businessSaved(workspace)
  return refusal ?? statusOf(workspace)
}

/**
 * The lead time new quotes start with, or null when the shop quotes none; undefined for no
 * workspace.
 */
export const getDefaultLeadTime = async (
  workspaceId: string,
): Promise<LeadTime | null | undefined> => {
  await getDb()
  const workspace = await Workspace.findOne({ where: { id: workspaceId } })
  return workspace ? toLeadTime(workspace.leadTime) : undefined
}

/**
 * Set the lead time new quotes start with. Quotes already made keep their own: each is an offer,
 * and changing the default must not change what a customer was already quoted.
 */
export const saveDefaultLeadTime = async (
  workspaceId: string,
  leadTime: LeadTime | null,
): Promise<'saved' | 'not_found'> => {
  await getDb()
  const { affected } = await Workspace.update({ id: workspaceId }, { leadTime })
  return affected === 1 ? 'saved' : 'not_found'
}
