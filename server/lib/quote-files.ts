import { randomUUID } from 'node:crypto'
import { partMarked } from '@toolpath/quoting'
import { In, type EntityManager } from 'typeorm'
import { MAX_PURCHASE_ORDER_BYTES } from '../../src/pay/purchase-order'
import { getDb } from '../data/db'
import { Part } from '../data/entities/part'
import { Quote } from '../data/entities/quote'
import { QuoteFile, type PreviewType } from '../data/entities/quote-file'
import { QuoteFilePart } from '../data/entities/quote-file-part'
import { filenameStem, looksLikePdf, quotePrefix, removeBytes } from './purchase-orders'
import { getObjectStore } from './storage'
import { isObject } from '../../src/common/is-record'

/**
 * The shop's files on a quote: drawings, images, anything, each linked to any of its parts.
 *
 * Only the shop reaches them, signed in, and every lookup names the workspace first. The bytes are
 * still whoever sent them to the shop, so how a file is served is never taken from its name or the
 * type its browser claimed: it is a download, unless its own first bytes are a PDF, PNG or JPEG,
 * which alone may be previewed as that type.
 */

/** The same limit as a purchase order's. */
export const MAX_QUOTE_FILE_BYTES = MAX_PURCHASE_ORDER_BYTES

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_HEADER = [0xff, 0xd8, 0xff]

const opensWith = (bytes: Uint8Array, header: Array<number>): boolean =>
  bytes.byteLength >= header.length && header.every((byte, at) => bytes[at] === byte)

/** What a file can be previewed as, from its own bytes; null for a download only. */
export const previewTypeOf = (bytes: Uint8Array): PreviewType | null => {
  if (looksLikePdf(bytes)) {
    return 'application/pdf'
  }
  if (opensWith(bytes, PNG_HEADER)) {
    return 'image/png'
  }
  if (opensWith(bytes, JPEG_HEADER)) {
    return 'image/jpeg'
  }
  return null
}

const EXTENSION = /\.[A-Za-z0-9]{1,10}$/

/** An uploaded file's name as it is kept, with the extension it came with. */
export const quoteFileFilename = (name: string): string => {
  const stem = filenameStem(name, EXTENSION)
  const extension = stem === null ? '' : (EXTENSION.exec(name)?.[0] ?? '')
  return `${stem ?? 'file'}${extension}`
}

export interface QuoteFileSummary {
  id: string
  filename: string
  sizeBytes: number
  previewType: PreviewType | null
  createdAt: string
  /** The parts it is linked to, on any of the quote's revisions. */
  partIds: Array<string>
}

const summaryOf = (file: QuoteFile, partIds: Array<string>): QuoteFileSummary => ({
  id: file.id,
  filename: file.filename,
  sizeBytes: file.sizeBytes,
  previewType: file.previewType,
  createdAt: file.createdAt.toISOString(),
  partIds,
})

export const findWorkspaceQuote = async (
  workspaceId: string,
  quoteId: string,
): Promise<Quote | null> => {
  await getDb()
  return Quote.findOne({ where: { id: quoteId, workspaceId } })
}

const findWorkspaceFile = async (
  workspaceId: string,
  quoteId: string,
  fileId: string,
): Promise<QuoteFile | null> => {
  await getDb()
  return QuoteFile.createQueryBuilder('file')
    .innerJoin('file.quote', 'quote')
    .where('file.id = :fileId', { fileId })
    .andWhere('file.quoteId = :quoteId', { quoteId })
    .andWhere('quote.workspaceId = :workspaceId', { workspaceId })
    .getOne()
}

/** The quote's files, oldest first, or null when the quote is not this workspace's. */
export const listQuoteFiles = async (
  workspaceId: string,
  quoteId: string,
): Promise<Array<QuoteFileSummary> | null> => {
  if (!(await findWorkspaceQuote(workspaceId, quoteId))) {
    return null
  }
  const files = await QuoteFile.find({ where: { quoteId }, order: { createdAt: 'ASC', id: 'ASC' } })
  const links =
    files.length > 0
      ? await QuoteFilePart.find({ where: { fileId: In(files.map((file) => file.id)) } })
      : []
  return files.map((file) =>
    summaryOf(
      file,
      links.filter((link) => link.fileId === file.id).map((link) => link.partId),
    ),
  )
}

/** A name as matched with a part's: trimmed, in any case, without its final extension. */
const nameStem = (name: string): string =>
  name.trim().replace(EXTENSION, '').trim().toLocaleLowerCase()

/**
 * Whether an uploaded file is named for a part: its name, without its folder or extension, is the
 * part's, trimmed and in any case. A part's name is usually its upload's without the extension,
 * which a dotted name (`Bracket v1.2`) keeps whole, so both it and it less an extension are tried.
 */
export const namedForPart = (uploaded: string, partName: string): boolean => {
  const stem = nameStem(uploaded.split(/[/\\]/).pop() ?? '')
  return (
    stem !== '' && (stem === partName.trim().toLocaleLowerCase() || stem === nameStem(partName))
  )
}

/**
 * Keep a file on a quote already found to be the workspace's, linked to the marked parts of its
 * latest revision it is named for (`namedForPart`). Bytes first, then the row and its links in one
 * transaction, so a row never names bytes that are not there; the bytes are removed again if the
 * row is not written. Pending imports may reuse their held bytes instead; their cleanup record owns
 * those bytes until the claim commits and relocates them.
 */
export const addQuoteFile = async (
  quote: Pick<Quote, 'id' | 'workspaceId'>,
  upload: { filename: string; bytes: Uint8Array; storageKey?: string },
  manager?: EntityManager,
): Promise<QuoteFileSummary> => {
  const id = randomUUID()
  const storageKey = upload.storageKey ?? `${quotePrefix(quote.workspaceId, quote.id)}files/${id}`
  const previewType = previewTypeOf(upload.bytes)
  // A pending import already owns these bytes. Reuse them until its committed claim relocates
  // them: rolling back the claim must not leave an untracked copy in the quote's storage.
  if (!upload.storageKey) {
    await getObjectStore().put(storageKey, upload.bytes, previewType ?? 'application/octet-stream')
  }
  try {
    const db = await getDb()
    return await (manager ?? db).transaction(async (manager) => {
      const file = await manager.save(
        manager.create(QuoteFile, {
          id,
          quoteId: quote.id,
          storageKey,
          filename: quoteFileFilename(upload.filename),
          sizeBytes: upload.bytes.byteLength,
          previewType,
        }),
      )
      const parts = await manager
        .createQueryBuilder(Part, 'part')
        .innerJoin('part.revision', 'revision')
        .select(['part.id', 'part.name', 'part.unmarked'])
        .where('revision.quoteId = :quoteId', { quoteId: quote.id })
        .andWhere('revision.lockedAt IS NULL')
        .getMany()
      const partIds = parts
        .filter((part) => partMarked(part) && namedForPart(upload.filename, part.name))
        .map((part) => part.id)
      if (partIds.length > 0) {
        await manager.insert(
          QuoteFilePart,
          partIds.map((partId) => ({ fileId: id, partId })),
        )
      }
      return summaryOf(file, partIds)
    })
  } catch (err) {
    if (!upload.storageKey) {
      await removeBytes(storageKey)
    }
    throw err
  }
}

/** A file and its bytes, or null when it is not this workspace's quote's or its bytes are gone. */
export const readQuoteFile = async (
  workspaceId: string,
  quoteId: string,
  fileId: string,
): Promise<{ file: QuoteFile; bytes: Uint8Array } | null> => {
  const file = await findWorkspaceFile(workspaceId, quoteId, fileId)
  const bytes = file ? await getObjectStore().get(file.storageKey) : null
  return file && bytes ? { file, bytes } : null
}

/** Delete a file: its row and links, then its bytes, best effort. False when it is not found. */
export const deleteQuoteFile = async (
  workspaceId: string,
  quoteId: string,
  fileId: string,
): Promise<boolean> => {
  const db = await getDb()
  const storageKey = await db.transaction(async (manager) => {
    const file = await manager
      .createQueryBuilder(QuoteFile, 'file')
      .innerJoin('file.quote', 'quote')
      .where('file.id = :fileId AND file.quoteId = :quoteId AND quote.workspaceId = :workspaceId', {
        fileId,
        quoteId,
        workspaceId,
      })
      .setLock('pessimistic_write', undefined, ['file'])
      .getOne()
    if (!file) {
      return null
    }
    await manager.delete(QuoteFile, { id: file.id })
    return file.storageKey
  })
  if (!storageKey) {
    return false
  }
  await removeBytes(storageKey)
  return true
}

/**
 * Link a file to a part of the same quote, or unlink it; either twice is the same as once. Any
 * revision's part, locked or not: files are not a revision's. False when the file or the part is
 * not this workspace's quote's.
 */
export const setQuoteFilePart = async (
  workspaceId: string,
  quoteId: string,
  fileId: string,
  partId: string,
  linked: boolean,
): Promise<boolean> => {
  const file = await findWorkspaceFile(workspaceId, quoteId, fileId)
  const partOfQuote =
    file !== null &&
    (await Part.createQueryBuilder('part')
      .innerJoin('part.revision', 'revision')
      .where('part.id = :partId', { partId })
      .andWhere('revision.quoteId = :quoteId', { quoteId: file.quoteId })
      .getExists())
  if (!partOfQuote) {
    return false
  }
  if (!linked) {
    await QuoteFilePart.delete({ fileId, partId })
    return true
  }
  try {
    await QuoteFilePart.createQueryBuilder()
      .insert()
      .values({ fileId, partId })
      .orIgnore()
      .execute()
  } catch (error) {
    // The file or the part was deleted since it was looked up: answered as if it never was.
    if (isObject(error) && error.code === '23503') {
      return false
    }
    throw error
  }
  return true
}
