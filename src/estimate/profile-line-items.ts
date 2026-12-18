import type { QuoteLineItem } from '../quotes/quote-line-items'
import { isRecord } from '../quotes/offer/guards'

export interface ProfileLineItem {
  id: string
  name: string
  amount: number
  scope: 'perPart' | 'quote'
}

export const MAX_PROFILE_LINE_ITEMS = 50
export const MAX_PROFILE_LINE_ITEM_NAME = 120
export const MAX_PROFILE_LINE_ITEM_AMOUNT = 9_999_999_999.99

export const PROFILE_LINE_PREFIX = 'profile:'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const parseProfileLineItems = (value: unknown): Array<ProfileLineItem> | null => {
  if (!Array.isArray(value) || value.length > MAX_PROFILE_LINE_ITEMS) {
    return null
  }
  const ids = new Set<string>()
  const items: Array<ProfileLineItem> = []
  for (const entry of value) {
    if (!isRecord(entry)) {
      return null
    }
    const { id, name, amount, scope } = entry
    if (
      typeof id !== 'string' ||
      !UUID.test(id) ||
      ids.has(id.toLowerCase()) ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.trim().length > MAX_PROFILE_LINE_ITEM_NAME ||
      typeof amount !== 'number' ||
      !Number.isFinite(amount) ||
      amount < 0 ||
      amount > MAX_PROFILE_LINE_ITEM_AMOUNT ||
      (scope !== 'perPart' && scope !== 'quote')
    ) {
      return null
    }
    ids.add(id.toLowerCase())
    items.push({
      id: id.toLowerCase(),
      name: name.trim(),
      amount: Math.round(amount * 100) / 100,
      scope,
    })
  }
  return items
}

export const profileLineKey = (id: string): string => `${PROFILE_LINE_PREFIX}${id}`

export const isProfileLineKey = (key: string): boolean =>
  key.startsWith(PROFILE_LINE_PREFIX) && UUID.test(key.slice(PROFILE_LINE_PREFIX.length))

/** Overrides belong to rows still supplied by the applied profile. */
export const pruneProfileLinePatches = <Patch>(
  patches: Record<string, Patch>,
  items: ReadonlyArray<ProfileLineItem>,
): Record<string, Patch> => {
  const active = new Set(items.map((item) => profileLineKey(item.id)))
  const kept = Object.entries(patches).filter(([key]) => !isProfileLineKey(key) || active.has(key))
  return kept.length === Object.keys(patches).length ? patches : Object.fromEntries(kept)
}

export const jobChargesFromProfile = (
  items: ReadonlyArray<ProfileLineItem>,
): Array<QuoteLineItem> =>
  items
    .filter((item) => item.scope === 'quote')
    .map((item) => ({
      id: profileLineKey(item.id),
      name: item.name,
      quantity: 1,
      unitPrice: item.amount,
    }))
