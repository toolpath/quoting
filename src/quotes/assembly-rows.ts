import {
  assemblyStateOf,
  combinedArtifact,
  isSinglePart,
  moveForAssembly,
  PART_STAGES,
  partMade,
  partMarked,
  partsByAssembly,
  planDetailOf,
  type PartStage,
  type StageMove,
} from '@toolpath/quoting'
import type { PartSummary } from '../api'

/*
  A quote's parts as the shop's lists show them: one row, card or line per assembly. An assembly of
  one part ×1 is that part, shown as a part always was. Any other — more than one part, or a part
  counted other than 1 — is split: its own row with its stage, approval, quantity and No quote, its
  parts beneath it, a part counted 0 among them as not made. The rules are `@toolpath/quoting`'s.
*/

/** The parts of an assembly the shop has marked: a part not marked is one of its bodies. */
export const markedParts = <P extends Pick<PartSummary, 'unmarked'>>(
  parts: ReadonlyArray<P>,
): Array<P> => parts.filter(partMarked)

/**
 * Whether an assembly is listed split, as its own row with its parts beneath: its parts marked
 * anything but one part ×1 (`isSinglePart`), or one part ×1 with bodies of its file not quoted,
 * which are marked on its Plan page's tree. A part not marked is a body, not one of its parts: a
 * part cut from a blank of its file is one row, as a part alone. The documents read `isSinglePart`
 * alone: a body not quoted is on none.
 */
export const itemSplit = (
  parts: ReadonlyArray<Pick<PartSummary, 'count' | 'unmarked' | 'assemblyBodiesUnmarked'>>,
): boolean => !isSinglePart(markedParts(parts)) || (parts[0]?.assemblyBodiesUnmarked ?? 0) > 0

/**
 * Whether an assembly's pages are its own (routing, the Plan page's shell in assembly mode): listed
 * split (`itemSplit`), or a part marked cut from a body of its file, so its blank is drawn round it
 * as its stock, though the list shows it as one part.
 */
export const assemblySplit = (
  parts: ReadonlyArray<
    Pick<PartSummary, 'count' | 'unmarked' | 'assemblyBodiesUnmarked' | 'stockBodyIndex'>
  >,
): boolean =>
  itemSplit(parts) || markedParts(parts).some((part) => (part.stockBodyIndex ?? null) !== null)

/** One assembly in a list: its parts in the list's order, and whether it reads as its one part. */
export interface AssemblyItem {
  /** The assembly's id. */
  id: string
  /** Its one part's name where it reads as that part; the assembly's otherwise. */
  name: string
  parts: Array<PartSummary>
  /**
   * One part, counted 1, and no body not quoted (`itemSplit`): shown as that part, exactly as a
   * part alone always was.
   */
  single: boolean
  /** The part that stands for it: its one part, or its first part made. */
  lead: PartSummary
}

/**
 * The parts by assembly, each where its first part is listed. A split assembly lists every part it
 * has, a part not made among them; a single part is its own item.
 *
 * `all` are every part the page holds, where `parts` are only those a filter or sort kept: an
 * assembly is listed where any of its parts is kept, with all of its parts, so it is never taken
 * for a single part because one of its parts alone matched.
 */
export const assemblyItems = (
  parts: ReadonlyArray<PartSummary>,
  all: ReadonlyArray<PartSummary> = parts,
): Array<AssemblyItem> => {
  const whole = new Map(partsByAssembly(all).map((members) => [members[0]!.assemblyId, members]))
  return partsByAssembly(parts).map((kept) => {
    const members = whole.get(kept[0]!.assemblyId) ?? kept
    const single = !itemSplit(members)
    const lead = members.find(partMade) ?? members[0]!
    return {
      id: lead.assemblyId,
      name: single ? lead.name : lead.assemblyName,
      parts: members,
      single,
      lead,
    }
  })
}

/**
 * What a split assembly is called beneath its name: how many parts it has marked — a body not
 * quoted is none of them — or that it has none.
 */
export const assemblyNote = (parts: ReadonlyArray<Pick<PartSummary, 'unmarked'>>): string => {
  const marked = markedParts(parts).length
  return marked === 0
    ? 'Assembly · no part marked'
    : `Assembly · ${marked} ${marked === 1 ? 'part' : 'parts'}`
}

/** How many bodies of an assembly's file are not quoted, as its list says: `2 bodies not quoted`. */
export const bodiesNotQuotedNote = (count: number): string =>
  `${count} ${count === 1 ? 'body' : 'bodies'} not quoted`

/**
 * A split assembly's card, compactly: how many parts it has marked (its one part's count, for one), and on
 * the Plan page, how many of those made are planned while any is not.
 */
export const assemblyProgress = ({ parts }: Pick<AssemblyItem, 'parts'>): string => {
  const made = parts.filter(partMade)
  const planned = made.filter((part) => [null, 'ready'].includes(planDetailOf(part))).length
  // Its parts marked: a body not quoted is no part of it.
  const marked = markedParts(parts)
  const count = marked.length === 1 ? `×${marked[0]!.count}` : `${marked.length} parts`
  return planned < made.length ? `${count} · ${planned}/${made.length} planned` : count
}

/**
 * The assembly as a part, for the controls a part's status is shown and moved with: its name, its
 * worst part's state (`assemblyStateOf`), its parts' plans and estimates combined
 * (`combinedArtifact`), and planned once every part made is, and not marked where none of its
 * parts is. Its stage, quantity and No quote are its own, which every part carries.
 */
export const assemblyStanding = ({ parts, lead, name }: AssemblyItem): PartSummary => {
  const made = parts.filter(partMade)
  const reading = made.length > 0 ? made : parts
  const { state } = assemblyStateOf(
    parts.map((part) => ({ partId: part.id, state: part.state, count: part.count })),
  )
  return {
    ...lead,
    name,
    state,
    plan: combinedArtifact(reading.map((part) => part.plan)),
    estimate: combinedArtifact(reading.map((part) => part.estimate)),
    planned: reading.every((part) => part.planned),
    // None marked: its status says so (`statusOf`), not its upload's row's hold.
    unmarked: !parts.some(partMarked),
  }
}

/** One assembly move (`moveForAssembly`), or null where it is no move. */
export const assemblyMove = (
  parts: ReadonlyArray<PartSummary>,
  to: PartStage,
): StageMove | null => {
  const [first] = parts
  return first
    ? moveForAssembly(
        first.stage,
        parts.map((part) => ({
          partId: part.id,
          state: part.state,
          plan: part.plan,
          estimate: part.estimate,
          count: part.count,
        })),
        to,
      )
    : null
}

/** The moves on offer to an assembly, one for each other stage, refused ones with why. */
export const assemblyMoves = (
  parts: ReadonlyArray<PartSummary>,
): Array<{ to: PartStage; move: StageMove }> =>
  PART_STAGES.flatMap((to) => {
    const move = assemblyMove(parts, to)
    return move ? [{ to, move }] : []
  })

/**
 * What a quote's items are called where a count of them is said: parts while every one is a part
 * alone ×1, as they always were; items once one is an assembly, since a count, a sign-off and No
 * quote are then the assembly's.
 */
export type ItemWord = 'part' | 'item'

export const itemWord = (parts: ReadonlyArray<PartSummary>): ItemWord =>
  assemblyItems(parts).every((item) => item.single) ? 'part' : 'item'

/** `1 part`, `3 items`. */
export const itemCount = (count: number, word: ItemWord): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * Whether a quote has nothing uploaded, so its row offers an upload: no part row at all. Not the
 * server's `partCount`, which counts parts marked: a file with none marked is on the quote, its
 * bodies to choose from.
 */
export const nothingUploaded = (parts: ReadonlyArray<unknown>): boolean => parts.length === 0

/**
 * What a quote's row on the dashboard counts, of its parts marked: the assemblies it offers — a part
 * alone ×1 is one, as it always was, and so is an assembly of many parts; one with no part marked
 * is none — and those left off it, by assembly; the parts flagged on it, since a flag is a part's.
 * Said as parts while every one is a part alone, as items once one is an assembly.
 */
export const quoteCounts = (
  parts: ReadonlyArray<PartSummary>,
): { quoted: number; left: number; flagged: number; word: ItemWord } => {
  const marked = markedParts(parts)
  const items = assemblyItems(marked)
  const quoted = items.filter((item) => !item.lead.noQuote).length
  return {
    quoted,
    left: items.length - quoted,
    flagged: marked.filter((part) => part.flagged && !part.noQuote).length,
    word: itemWord(marked),
  }
}
