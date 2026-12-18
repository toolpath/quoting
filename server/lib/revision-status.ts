import {
  countPerAssembly,
  quotedAssemblyCounts,
  quoteStatus,
  type AssemblyMember,
  type QuoteStatus,
} from '@toolpath/quoting'
import { Part } from '../data/entities/part'
import type { QuoteRevision } from '../data/entities/quote-revision'
import { partStandingsFor, type PartStanding } from './part-pipeline'

export type PartStandings = ReadonlyMap<string, PartStanding>

/** The parts of these revisions with their assemblies, in the order the quote lists them. */
export const partsForRevisions = async (revisionIds: Array<string>): Promise<Array<Part>> =>
  revisionIds.length === 0
    ? []
    : Part.createQueryBuilder('part')
        .innerJoinAndSelect('part.assembly', 'assembly')
        .where('part.revisionId IN (:...revisionIds)', { revisionIds })
        .orderBy('part.position', 'ASC')
        .addOrderBy('part.createdAt', 'ASC')
        .getMany()

/**
 * What decides a quote's status, by assembly (`quotedAssemblyCounts`): the assemblies being quoted,
 * and how many of them are signed off. One set to No quote counts for neither.
 */
const quotedCounts = (
  parts: ReadonlyArray<Part>,
  standings: PartStandings,
): { assemblyCount: number; estimatedAssemblyCount: number } => {
  const assemblies = new Map<
    string,
    { noQuote: boolean; parts: Array<Pick<AssemblyMember, 'state' | 'count'>> }
  >()
  for (const part of parts) {
    const assembly = assemblies.get(part.assemblyId) ?? {
      noQuote: part.assembly.noQuote,
      parts: [],
    }
    assembly.parts.push({
      state: standings.get(part.id)?.state ?? { kind: 'gone' },
      count: countPerAssembly(part),
    })
    assemblies.set(part.assemblyId, assembly)
  }
  return quotedAssemblyCounts(assemblies.values())
}

/**
 * A revision's status (`quoteStatus`) from its stamps and its parts with their standings: the one
 * reading of new, estimated, sent, won and lost, for the quote pages and the server alike. No
 * revision reads as its stamps cleared.
 */
export const statusOf = (
  revision: Pick<QuoteRevision, 'sentAt' | 'outcome'> | undefined,
  parts: ReadonlyArray<Part>,
  standings: PartStandings,
): QuoteStatus =>
  quoteStatus({
    sentAt: revision?.sentAt ?? null,
    outcome: revision?.outcome ?? null,
    // Only the parts being quoted: one set to No quote holds nothing up.
    ...quotedCounts(parts, standings),
  })

/** One revision's status, read as the quote page reads it (`statusOf`). */
export const revisionStatus = async (
  revision: Pick<QuoteRevision, 'id' | 'sentAt' | 'outcome'>,
): Promise<QuoteStatus> => {
  const parts = await partsForRevisions([revision.id])
  return statusOf(revision, parts, await partStandingsFor(parts))
}
