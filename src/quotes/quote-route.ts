import {
  documentParts,
  onPlanPage,
  partMarked,
  partsByAssembly,
  quotedParts,
  type DocumentPart,
} from '@toolpath/quoting'
import type { PartSummary, QuoteStatus } from '../api'
import { assemblySplit, type ItemWord } from './assembly-rows'

/*
  Where the quote document lives, when it opens, and which parts are on it — said once.

  The document itself is being reworked (templates, export and send dialogs), and whatever it
  becomes, the pages that lead to it — the parts list's Generate Quote, the timeline,
  the quote page deciding what to show — ask these rather than knowing the route or the rules
  themselves. A change to any of them is a change here.
*/

/** The quote's own page: its parts, which is where every part is opened from. */
export const quotePath = (quoteId: string): string => `/quotes/${quoteId}`

/** The quote document, relative to nothing: the path to put a revision on and navigate to. */
export const quoteDocumentPath = (quoteId: string): string => `/quotes/${quoteId}/quote`

/** A paid revision's invoice: what the customer paid for, and where it is refunded. */
export const invoicePath = (quoteId: string): string => `/quotes/${quoteId}/invoice`

/** A customer's purchase order: the PDF to read, and where the order is confirmed. */
export const purchaseOrderReviewPath = (quoteId: string): string =>
  `/quotes/${quoteId}/purchase-order`

/** A part's two pages: how it is made, and what it costs. */
export const PART_TABS = ['estimate', 'plan', 'program'] as const
export type PartTab = (typeof PART_TABS)[number]

export const isPartTab = (value: string | undefined): value is PartTab =>
  PART_TABS.some((tab) => tab === value)

/** A part as its address names it: the assembly it is one of, and the part itself. */
type PartAddress = Pick<PartSummary, 'id' | 'assemblyId'>

/**
 * An assembly's page with no part chosen: its parts together, on its Plan page (assembly mode) or
 * its Estimate page (its quantity, its parts' counts and what they come to).
 */
export const assemblyPath = (quoteId: string, assemblyId: string, tab: PartTab = 'plan'): string =>
  `/quotes/${quoteId}/assemblies/${assemblyId}${tab === 'estimate' ? '' : `/${tab}`}`

/**
 * A part's page: its assembly's, on the estimate unless another tab is named, with the part
 * chosen by `?part=` — a search param, so moving between an assembly's parts keeps the page.
 */
export const partPath = (quoteId: string, part: PartAddress, tab: PartTab = 'estimate'): string =>
  `${assemblyPath(quoteId, part.assemblyId, tab)}?part=${part.id}`

/**
 * The page a part opens on, which its stage decides: the plan in Plan Part and Review Plan, the
 * estimate in Estimate — and none in Quote, where the part is read on the quote's Quote page. One
 * stage is worked on at a time.
 */
export const tabFor = (part: Pick<PartSummary, 'stage'>): PartTab | null =>
  onPlanPage(part.stage) ? 'plan' : part.stage === 'quote' ? null : 'estimate'

/** Where a part opens: its page, on the tab its stage opens — or, in Quote, the quote's Quote page. */
export const partStagePath = (
  quoteId: string,
  part: PartAddress & Pick<PartSummary, 'stage'>,
): string => {
  const tab = tabFor(part)
  return tab === null ? quoteDocumentPath(quoteId) : partPath(quoteId, part, tab)
}

/**
 * Where an item of the list or the lanes opens: a part alone ×1 as its part does
 * (`partStagePath`); a split assembly its own page, on the tab its stage opens — or, in Quote, the
 * quote's Quote page, as a part in Quote does.
 */
export const itemStagePath = (
  quoteId: string,
  item: { id: string; single: boolean; lead: PartAddress & Pick<PartSummary, 'stage'> },
): string => {
  if (item.single) {
    return partStagePath(quoteId, item.lead)
  }
  const tab = tabFor(item.lead)
  return tab === null ? quoteDocumentPath(quoteId) : assemblyPath(quoteId, item.id, tab)
}

/** What a part's link opens, for its accessible name: its Estimate page, or the Quote. */
export const partOpens = (part: Pick<PartSummary, 'stage'>): string =>
  tabFor(part) === null ? 'Quote' : 'Estimate'

/**
 * Where a part's page on `tab` is taken instead, or null where it is the page its stage works on:
 * another tab (an old bookmark, a part that has just moved on), or the quote's Quote page for a
 * part in Quote, which has no page.
 */
export const partRedirect = (
  quoteId: string,
  part: PartAddress & Pick<PartSummary, 'stage'>,
  tab: PartTab,
): string | null =>
  tabFor(part) === (tab === 'program' ? 'estimate' : tab) ? null : partStagePath(quoteId, part)

/** What a part page's address comes to, among the revision's parts in hand. */
export type PartRoute<P> =
  /** The page of this part, as addressed. */
  | { kind: 'part'; part: P }
  /** The page of this part at another address, to be put in this one's place. */
  | { kind: 'redirect'; part: P; to: string }
  /**
   * A split assembly's page with no part chosen — its parts together, on the tab its stage opens —
   * and the address to put in this one's place, or null where this is it.
   */
  | {
      kind: 'assembly'
      assemblyId: string
      parts: ReadonlyArray<P>
      tab: PartTab
      to: string | null
    }
  /** No part here: the quote's own page shows, as for a stale link. */
  | { kind: 'none' }

/**
 * Read a part page's address: `/assemblies/:assemblyId[/:tab]?part=` (`selected`), or an old
 * `/parts/:partId[/:tab]`.
 *
 * - An old part address goes on to its assembly's, the part chosen, on the tab its stage opens.
 *   It is looked up by part id alone, and answered with an assembly address, which is never read
 *   as a part's: so it can't loop, and a migrated assembly — whose id is its anchor part's — can't
 *   be taken for another of its parts. A part this revision doesn't have is none.
 * - An assembly address is looked up among the parts' assemblies alone: a part's id names none.
 *   Without `?part=`, or with one that is not one of its parts marked, a split assembly (more than
 *   one part, a part counted other than 1, bodies not quoted, or a part cut from a body of its file: `assemblySplit`) opens its own page on the tab its stage opens, without
 *   the param: assembly mode on the plan, its quantity, counts and roll-up on the estimate. In
 *   Quote, addressed on the estimate without `?part=`, it opens its Estimate page all the same:
 *   its counts are edited there in Quote too (`assemblyPath`, the list's Counts). Otherwise — an
 *   assembly of one part ×1, or any other address in Quote — it opens on its first part made: one
 *   part ×1 is that part's page, exactly as a part alone always was.
 * - Either way, a part's page on another tab than its stage's goes there (`partRedirect`).
 */
export const resolvePartRoute = <
  P extends PartAddress &
    Pick<PartSummary, 'stage' | 'count' | 'unmarked' | 'assemblyBodiesUnmarked' | 'stockBodyIndex'>,
>(
  quoteId: string,
  parts: ReadonlyArray<P>,
  address: {
    assemblyId?: string | undefined
    partId?: string | undefined
    selected: string | null
    tab: PartTab
  },
): PartRoute<P> => {
  if (address.tab === 'program' && address.partId === undefined) {
    const explicit = parts.find(
      (part) =>
        part.assemblyId === address.assemblyId && part.id === address.selected && partMarked(part),
    )
    if (!explicit) {
      const fallback = resolvePartRoute(quoteId, parts, { ...address, tab: 'estimate' })
      if (fallback.kind === 'part') {
        return { kind: 'redirect', part: fallback.part, to: partPath(quoteId, fallback.part) }
      }
      if (fallback.kind === 'assembly' && fallback.to === null) {
        return { ...fallback, to: assemblyPath(quoteId, fallback.assemblyId, fallback.tab) }
      }
      return fallback
    }
  }
  let part: P | undefined
  if (address.partId !== undefined) {
    part = parts.find((candidate) => candidate.id === address.partId)
  } else if (address.assemblyId !== undefined) {
    const members = parts.filter((candidate) => candidate.assemblyId === address.assemblyId)
    // A part not marked is one of the assembly's bodies, with no page: the assembly's opens.
    part = members.find((member) => member.id === address.selected && partMarked(member))
    const lead = members[0]
    // In Quote, its counts stay open to edit: on its Estimate page, where that is addressed.
    const counts = lead?.stage === 'quote' && address.tab === 'estimate' && !address.selected
    const tab = lead ? (tabFor(lead) ?? (counts ? 'estimate' : null)) : null
    if (!part && tab && assemblySplit(members)) {
      const here = address.tab === tab && address.selected === null
      return {
        kind: 'assembly',
        assemblyId: address.assemblyId,
        parts: members,
        tab,
        to: here ? null : assemblyPath(quoteId, address.assemblyId, tab),
      }
    }
    part ??= members.find((member) => member.count > 0) ?? lead
  }
  if (!part) {
    return { kind: 'none' }
  }
  const to =
    partRedirect(quoteId, part, address.tab) ??
    (address.partId !== undefined || part.id !== address.selected
      ? partPath(
          quoteId,
          part,
          address.partId !== undefined && address.tab === 'program' ? 'estimate' : address.tab,
        )
      : null)
  return to === null ? { kind: 'part', part } : { kind: 'redirect', part, to }
}

/**
 * Why the quote cannot go to the customer yet — a link made, or marked sent — or null when it can:
 * its parts priced, and none left out of it. Said on the disabled buttons.
 */
export const notReadyToSend = (
  pricing: 'pricing' | 'failed' | 'priced',
  leftOutNames: ReadonlyArray<string>,
  /** What its items are called (`itemWord`): parts alone, or items once one is an assembly. */
  word: ItemWord = 'part',
): string | null =>
  pricing === 'pricing'
    ? 'Pricing the parts…'
    : pricing === 'failed'
      ? 'Quote pricing is unavailable'
      : leftOutNames.length > 0
        ? `Move every ${word} to Quote first`
        : null

/**
 * Whether the quote can be built: there is a part marked on it — a body not quoted is none. Signing every part off is not required —
 * a quote can go out ahead of the last sign-off, and Generate Quote says so when it does. A quote
 * past `new` has had parts on it, so it opens whatever the list in hand holds.
 */
export const canBuildQuote = (quote: {
  status: QuoteStatus
  parts: ReadonlyArray<Pick<PartSummary, 'noQuote' | 'unmarked'>>
}): boolean => quote.status !== 'new' || quotedParts(quote.parts).some((part) => partMarked(part))

/**
 * How far the quote's sign-off has got, as Generate Quote counts it: the items it offers — each
 * assembly with a part made, whole — and how many of them are not signed off yet. Read through
 * `documentParts`, so a part counted 0 is neither counted nor waited on.
 */
export const signOffProgress = (
  parts: ReadonlyArray<DocumentPart>,
): { outstanding: number; quoted: number } => {
  const { inQuote, waiting } = documentParts(parts)
  return {
    outstanding: waiting.length,
    quoted: partsByAssembly(inQuote).length + waiting.length,
  }
}
