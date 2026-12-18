import { In, type EntityManager } from 'typeorm'
import type { TagInput, TagListing, TagSummary } from '../../src/common/tags'
import { getDb, insertUnlessAny } from '../data/db'
import { Quote } from '../data/entities/quote'
import { QuoteTag } from '../data/entities/quote-tag'
import { Tag } from '../data/entities/tag'

// Every lookup names the workspace, so another workspace's tag or quote id is the same as one that
// does not exist.

export type TagFailure = 'not_found' | 'duplicate_name'

const hasCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === code

const isDuplicate = (error: unknown): boolean => hasCode(error, '23505')

/** A foreign key naming a row that is not there. */
const isMissingKey = (error: unknown): boolean => hasCode(error, '23503')

const toTagSummary = (tag: Tag): TagSummary => ({ id: tag.id, name: tag.name, color: tag.color })

const IN_ORDER = { position: 'ASC', name: 'ASC' } as const

/** What a new workspace starts with, so the tag menus show what tags are for. */
const DEFAULT_TAGS = [
  { name: 'Needs review', color: 'orange' },
  { name: 'Expedite', color: 'red' },
] as const

export const seedTags = async (workspaceId: string, manager?: EntityManager): Promise<void> => {
  for (const [position, tag] of DEFAULT_TAGS.entries()) {
    await insertUnlessAny(
      Tag,
      { workspaceId, name: tag.name },
      { workspaceId, ...tag, position },
      manager,
    )
  }
}

export const listTags = async (workspaceId: string): Promise<Array<TagListing>> => {
  await getDb()
  const tags = await Tag.find({ where: { workspaceId }, order: IN_ORDER })
  if (tags.length === 0) {
    return []
  }
  const rows: Array<{ tagId: string; count: string }> = await QuoteTag.createQueryBuilder('qt')
    .select('qt.tagId', 'tagId')
    .addSelect('COUNT(*)', 'count')
    .where('qt.tagId IN (:...tagIds)', { tagIds: tags.map((tag) => tag.id) })
    .groupBy('qt.tagId')
    .getRawMany()
  const counts = new Map(rows.map((row) => [row.tagId, Number(row.count)]))
  return tags.map((tag) => ({ ...toTagSummary(tag), quoteCount: counts.get(tag.id) ?? 0 }))
}

export const createTag = async (
  workspaceId: string,
  input: TagInput,
): Promise<TagSummary | TagFailure> => {
  await getDb()
  const last = await Tag.findOne({
    where: { workspaceId },
    order: { position: 'DESC' },
    select: { id: true, position: true },
  })
  try {
    return toTagSummary(
      await Tag.save(Tag.create({ workspaceId, ...input, position: last ? last.position + 1 : 0 })),
    )
  } catch (error) {
    if (isDuplicate(error)) {
      return 'duplicate_name'
    }
    throw error
  }
}

export const updateTag = async (
  workspaceId: string,
  id: string,
  input: TagInput,
): Promise<'saved' | TagFailure> => {
  await getDb()
  try {
    const { affected } = await Tag.update({ id, workspaceId }, input)
    return affected !== undefined && affected !== 0 ? 'saved' : 'not_found'
  } catch (error) {
    if (isDuplicate(error)) {
      return 'duplicate_name'
    }
    throw error
  }
}

export const deleteTag = async (workspaceId: string, id: string): Promise<boolean> => {
  await getDb()
  return Boolean((await Tag.delete({ id, workspaceId })).affected)
}

/**
 * `ids` must be every one of the workspace's tags, once: a page that missed a change is refused.
 */
export const reorderTags = async (
  workspaceId: string,
  ids: ReadonlyArray<string>,
): Promise<'saved' | 'stale'> => {
  const db = await getDb()
  return db.transaction(async (manager) => {
    const tags = await manager.find(Tag, {
      where: { workspaceId },
      select: { id: true },
      lock: { mode: 'pessimistic_write' },
    })
    const known = new Set(tags.map((tag) => tag.id))
    if (
      new Set(ids).size !== ids.length ||
      ids.length !== known.size ||
      ids.some((id) => !known.has(id))
    ) {
      return 'stale' as const
    }
    for (const [position, id] of ids.entries()) {
      await manager.update(Tag, { id, workspaceId }, { position })
    }
    return 'saved' as const
  })
}

/** In one query, so a page of quotes is not one query per row. */
export const tagsForQuotes = async (
  quoteIds: ReadonlyArray<string>,
): Promise<Map<string, Array<TagSummary>>> => {
  const byQuote = new Map<string, Array<TagSummary>>()
  if (quoteIds.length === 0) {
    return byQuote
  }
  const rows = await QuoteTag.find({
    where: { quoteId: In([...quoteIds]) },
    relations: { tag: true },
    order: { tag: IN_ORDER },
  })
  for (const row of rows) {
    const tags = byQuote.get(row.quoteId)
    if (tags) {
      tags.push(toTagSummary(row.tag))
    } else {
      byQuote.set(row.quoteId, [toTagSummary(row.tag)])
    }
  }
  return byQuote
}

/**
 * Idempotent both ways, so two pages ticking different tags cannot undo each other. Tags are the
 * quote's, not a revision's, so a locked or ordered revision does not stop them.
 */
/**
 * Put the workspace's tags (checked already) on a quote, in the caller's transaction where there is one,
 * so a quote it is making can be tagged before it commits.
 */
export const addQuoteTags = async (
  quoteId: string,
  tagIds: ReadonlyArray<string>,
  manager?: EntityManager,
): Promise<void> => {
  if (tagIds.length === 0) {
    return
  }
  await (manager ?? (await getDb()).manager)
    .createQueryBuilder()
    .insert()
    .into(QuoteTag)
    .values(tagIds.map((tagId) => ({ quoteId, tagId })))
    .orIgnore()
    .execute()
}

export const setQuoteTag = async (
  workspaceId: string,
  quoteId: string,
  tagId: string,
  on: boolean,
): Promise<Array<TagSummary> | 'not_found' | 'unknown_tag'> => {
  await getDb()
  if (!(await Quote.exists({ where: { id: quoteId, workspaceId } }))) {
    return 'not_found'
  }
  if (on) {
    if (!(await Tag.exists({ where: { id: tagId, workspaceId } }))) {
      return 'unknown_tag'
    }
    try {
      await QuoteTag.createQueryBuilder().insert().values({ quoteId, tagId }).orIgnore().execute()
    } catch (error) {
      // The quote or the tag was deleted since it was looked up: answered as if it never was.
      if (isMissingKey(error)) {
        return (await Quote.exists({ where: { id: quoteId, workspaceId } }))
          ? 'unknown_tag'
          : 'not_found'
      }
      throw error
    }
  } else {
    await QuoteTag.delete({ quoteId, tagId })
  }
  return (await tagsForQuotes([quoteId])).get(quoteId) ?? []
}
