import type { QuotePresentationModel } from '../../src/quote-templates/model'
import { Part } from '../data/entities/part'
import { getDb } from '../data/db'
import { getPartThumbnail } from './engine'
import { readPartArtifacts, storePartArtifact, type StoredArtifact } from './part-artifacts'
import { failure, log } from '../log'

export interface QuoteThumbnail {
  contentType: 'image/png'
  base64: string
  dataUrl: string
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024

const quoteThumbnail = (artifact: StoredArtifact | null): QuoteThumbnail | null => {
  if (!artifact || !artifact.contentType.toLowerCase().startsWith('image/png')) {
    return null
  }
  const bytes = Buffer.from(artifact.body)
  if (
    bytes.length < PNG_SIGNATURE.length ||
    bytes.length > MAX_THUMBNAIL_BYTES ||
    !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return null
  }
  const base64 = bytes.toString('base64')
  return { contentType: 'image/png', base64, dataUrl: `data:image/png;base64,${base64}` }
}

/**
 * Load scoped part pictures for quote exports; a missing render leaves the part name in place.
 *
 * With no key — the customer's copy, which nobody signed in asked for — only the stored pictures
 * are used, and a part with none is not fetched from Toolpath.
 */
export const loadQuoteThumbnails = async (
  workspaceId: string,
  apiKey: string | null,
  partIds: Array<string>,
): Promise<Record<string, QuoteThumbnail>> => {
  if (partIds.length === 0) {
    return {}
  }
  await getDb()
  const parts = await Part.createQueryBuilder('part')
    .innerJoin('part.revision', 'revision')
    .innerJoin('revision.quote', 'quote')
    .where('part.id IN (:...partIds)', { partIds })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .getMany()
  const stored = await readPartArtifacts(
    parts.map((part) => part.id),
    'thumbnail',
  )
  const thumbnails = await Promise.all(
    parts.map(async (part) => {
      const saved = quoteThumbnail(stored.get(part.id) ?? null)
      if (saved) {
        return [part.id, saved] as const
      }
      if (!apiKey || !part.enginePartId) {
        return null
      }
      try {
        const fetched = await getPartThumbnail(apiKey, part.enginePartId)
        const thumbnail = quoteThumbnail(fetched)
        if (!fetched || !thumbnail) {
          return null
        }
        try {
          await storePartArtifact(
            workspaceId,
            part.id,
            'thumbnail',
            new Uint8Array(fetched.body),
            'image/png',
          )
        } catch (error) {
          log.warn('A quote part’s thumbnail could not be stored', {
            partId: part.id,
            ...failure(error),
          })
        }
        return [part.id, thumbnail] as const
      } catch (error) {
        log.warn('A quote part’s thumbnail could not be loaded', {
          partId: part.id,
          ...failure(error),
        })
        return null
      }
    }),
  )
  return Object.fromEntries(
    thumbnails.filter((entry): entry is NonNullable<typeof entry> => entry !== null),
  )
}

export const thumbnailDataUrls = (
  thumbnails: Record<string, QuoteThumbnail>,
): Record<string, string> =>
  Object.fromEntries(Object.entries(thumbnails).map(([partId, image]) => [partId, image.dataUrl]))

export const thumbnailCidUrls = (
  thumbnails: Record<string, QuoteThumbnail>,
): Record<string, string> =>
  Object.fromEntries(Object.keys(thumbnails).map((partId) => [partId, `cid:part-${partId}@quote`]))

/**
 * The parts a quote's documents picture: each part with a line or a row of its own. An assembly's
 * line has no picture, and its id is its assembly's, not a part's.
 */
export const thumbnailPartIds = (model: Pick<QuotePresentationModel, 'options'>): Array<string> => {
  const partIds = (lines: QuotePresentationModel['options']): Array<string> =>
    lines.flatMap((line) => [...(line.kind === 'part' ? [line.id] : []), ...partIds(line.rows)])
  return [...new Set(partIds(model.options))]
}
