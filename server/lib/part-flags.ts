import { In } from 'typeorm'
import { getDb } from '../data/db'
import { Part } from '../data/entities/part'
import { PartFlag } from '../data/entities/part-flag'
import { QuoteRevision } from '../data/entities/quote-revision'
import { Quote } from '../data/entities/quote'
import { isClosed } from './part-estimates'
import { findWorkspacePart } from './workspace-records'
import { holdRevision } from './revision-holds'

export interface PartFlagSummary {
  partId: string
  note: string
  flaggedAt: string
}

/** A note is one line in the row, so it is kept to a line's worth. */
export const MAX_NOTE = 500

const toSummary = (flag: Pick<PartFlag, 'partId' | 'note' | 'flaggedAt'>): PartFlagSummary => ({
  partId: flag.partId,
  note: flag.note,
  flaggedAt: flag.flaggedAt.toISOString(),
})

/** Which of these parts are flagged: what a list shows beside each, in one query. */
export const flaggedParts = async (partIds: ReadonlyArray<string>): Promise<Set<string>> => {
  if (partIds.length === 0) {
    return new Set()
  }
  await getDb()
  const flags = await PartFlag.find({
    select: { partId: true },
    where: { partId: In([...partIds]) },
  })
  return new Set(flags.map((flag) => flag.partId))
}

/**
 * The flags on one revision's parts, or null when the quote or revision is not this workspace's.
 */
export const listRevisionFlags = async (
  workspaceId: string,
  quoteId: string,
  revisionId: string,
): Promise<Array<PartFlagSummary> | null> => {
  await getDb()
  const quote = await Quote.findOne({ where: { id: quoteId, workspaceId } })
  const revision = quote
    ? await QuoteRevision.findOne({ where: { id: revisionId, quoteId } })
    : null
  if (!revision) {
    return null
  }
  const parts = await Part.find({ where: { revisionId }, select: { id: true } })
  if (parts.length === 0) {
    return []
  }
  const flags = await PartFlag.find({ where: { partId: In(parts.map((part) => part.id)) } })
  return flags.map(toSummary)
}

/**
 * Flag a part with a note, change the note, or clear the flag (`note` null). A closed revision —
 * superseded, or paid for — is a record of what was quoted, so its flags are left as they were.
 *
 * One upsert on the part's key rather than a read and then an insert, so two first flags on one
 * part at once both land — the later note winning — instead of the second tripping the key. The
 * first flag's time is kept when the note changes.
 */
export const setPartFlag = async (
  workspaceId: string,
  partId: string,
  note: string | null,
): Promise<PartFlagSummary | null | 'not_found' | 'locked'> => {
  const part = await findWorkspacePart(workspaceId, partId)
  if (!part) {
    return 'not_found'
  }
  if (await isClosed(part)) {
    return 'locked'
  }
  const db = await getDb()
  /*
    Held, as every write beneath a revision holds it: a flag set while the revision is being locked
    or paid is refused rather than written after, and one set while the part is being left off the
    quote (which clears its flag) lands before or after that, never on a part left off.
  */
  return db.transaction(async (manager) => {
    if ((await holdRevision(manager, part.revisionId)) !== 'open') {
      return 'locked' as const
    }
    const current = await manager.findOne(Part, {
      where: { id: partId },
      relations: { assembly: true },
    })
    if (note === null || !current || current.assembly.noQuote) {
      await manager.delete(PartFlag, { partId })
      return null
    }
    await manager.upsert(PartFlag, { partId, note: note.slice(0, MAX_NOTE) }, ['partId'])
    return toSummary(await manager.findOneByOrFail(PartFlag, { partId }))
  })
}
