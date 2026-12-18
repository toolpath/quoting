import type { EntityManager } from 'typeorm'
import { isProfileLineKey, type ProfileLineItem } from '../../src/estimate/profile-line-items'
import type { QuoteLineItem } from '../../src/quotes/quote-line-items'
import { EstimateProfile } from '../data/entities/estimate-profile'
import { QuoteRevision } from '../data/entities/quote-revision'

export const eachPartDefaults = (profile: Pick<EstimateProfile, 'defaultLineItems'> | null) =>
  (profile?.defaultLineItems ?? []).filter((item) => item.scope === 'perPart')

/** Copy one part's effective profile rows while its revision is held. */
export const partDefaultsFor = async (
  manager: EntityManager,
  workspaceId: string,
  revisionId: string,
  ownProfileId: string | null,
): Promise<Array<ProfileLineItem>> => {
  const profileId =
    ownProfileId ?? (await manager.findOneBy(QuoteRevision, { id: revisionId }))?.estimateProfileId
  return profileId
    ? eachPartDefaults(await manager.findOneBy(EstimateProfile, { workspaceId, id: profileId }))
    : []
}

export interface AppliedJobLineItems {
  version: number
  items: Array<QuoteLineItem>
}

/** Reapply the same profile while keeping changes made on this quote's charges. */
export const refreshJobCharges = (
  current: ReadonlyArray<QuoteLineItem>,
  original: ReadonlyArray<QuoteLineItem>,
  next: ReadonlyArray<QuoteLineItem>,
): Array<QuoteLineItem> => {
  const previousById = new Map(original.map((item) => [item.id, item]))
  const currentById = new Map(current.map((item) => [item.id, item]))
  const profileCharges = next.flatMap((item) => {
    const previous = previousById.get(item.id)
    const edited = currentById.get(item.id)
    if (!previous) {
      return [edited ?? item]
    }
    if (!edited) {
      return []
    }
    return [
      {
        ...item,
        name: edited.name === previous.name ? item.name : edited.name,
        quantity: edited.quantity === previous.quantity ? item.quantity : edited.quantity,
        unitPrice: edited.unitPrice === previous.unitPrice ? item.unitPrice : edited.unitPrice,
      },
    ]
  })
  return [...profileCharges, ...current.filter((item) => !isProfileLineKey(item.id))]
}
