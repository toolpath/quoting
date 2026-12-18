import { log } from '../log'
import { createHash, randomBytes } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import { config } from '../config'
import type { PendingImportView } from '../../src/api'
import { isCadFile } from '../../src/common/cad-files'
import { getDb, refusingTransaction } from '../data/db'
import { PendingImport } from '../data/entities/pending-import'
import { QuoteFile } from '../data/entities/quote-file'
import { PartArtifact } from '../data/entities/part-artifact'
import { artifactKey } from './part-artifacts'
import { quotePrefix } from './purchase-orders'
import type { RequestWorkspace } from './authorize'
import {
  importQuote,
  prepareImportFiles,
  persistImportFiles,
  optionsFromJson,
  planImport,
  senderOf,
  type ImportRefusal,
  type ImportResult,
} from './imports'
import { importClientOf } from './import-client'
import { getObjectStore } from './storage'

/*
  Files sent to `POST /api/imports` without a key, held until a signed-in browser claims them. The
  id is the only thing that reaches one, so it is 32 random bytes, and one is good for a day.
  Reading one claims nothing. The claim and all local import writes commit in one transaction, so
  interruption rolls them back together. A reload of a completed claim opens its quote.
*/

/** 32 random bytes, base64url. Checked before it is used in a key, so no id escapes `imports/`. */
const PENDING_IMPORT_ID = /^[A-Za-z0-9_-]{43}$/

/** Before this an unclaimed import has expired. */
const EXPIRY = `now() - interval '24 hours'`

export const PENDING_IMPORT_RATE_LIMIT = 600

/** Serialize byte/rate reservations across every replica, only while counting and inserting. */
const RESERVATION_LOCK = [5525577, 1] as const

const prefixOf = (id: string): string => `imports/${id}/`

const hashOf = (client: string): string =>
  createHash('sha256').update(importClientOf(client)).digest('hex')

/**
 * The bytes `client` (its address) holds reserved: imports not yet claimed, and claims not yet
 * cleaned. Its share is far below the ceiling on all, so one sender cannot fill it for everyone.
 */
const clientPendingBytes = async (client: string, manager: EntityManager): Promise<number> => {
  const rows = await manager.query<Array<{ bytes: string }>>(
    `SELECT COALESCE(SUM("totalBytes"), 0) AS "bytes" FROM "pending_imports"
      WHERE "clientHash" = $1 AND "totalBytes" > 0`,
    [hashOf(client)],
  )
  // An aggregate without GROUP BY answers exactly one row.
  return Number(rows[0]!.bytes)
}

/**
 * How many imports `client` (its address) sent in the last minute that are held still: one claimed
 * no longer counts.
 */
export const recentPendingImports = async (
  client: string,
  manager?: EntityManager,
): Promise<number> => {
  const db = manager ?? (await getDb()).manager
  const rows = await db.query<Array<{ count: string }>>(
    `SELECT COUNT(*) AS "count" FROM "pending_imports"
      WHERE "clientHash" = $1 AND "createdAt" > now() - interval '1 minute'`,
    [hashOf(client)],
  )
  // An aggregate without GROUP BY answers exactly one row.
  return Number(rows[0]!.count)
}

/** Hold the files, rows first so a failure leaves no bytes nothing names. Returns the id. */
export const storePendingImport = async (input: {
  client: string
  from: string | null
  files: ReadonlyArray<File>
}): Promise<string | ImportRefusal> => {
  const id = randomBytes(32).toString('base64url')
  const db = await getDb()
  const totalBytes = input.files.reduce((sum, file) => sum + file.size, 0)
  const refusal = await db.transaction(async (manager): Promise<ImportRefusal | null> => {
    await manager.query('SELECT pg_advisory_xact_lock($1, $2)', [...RESERVATION_LOCK])
    if ((await recentPendingImports(input.client, manager)) >= PENDING_IMPORT_RATE_LIMIT) {
      return {
        status: 429,
        error: 'rate_limited',
        message: 'Too many imports. Try again in a minute.',
      }
    }
    const clientBytes = await clientPendingBytes(input.client, manager)
    if (clientBytes + totalBytes > config.server.pendingImportClientMaxBytes) {
      return {
        status: 429,
        error: 'client_imports_full',
        message: 'Too many imports from this sender are waiting. Open them, or try again later.',
      }
    }
    if ((await pendingImportBytes(manager)) + totalBytes > config.server.pendingImportMaxBytes) {
      return {
        status: 503,
        error: 'imports_full',
        message: 'Too many imports are waiting. Try again later.',
      }
    }
    await manager.insert(PendingImport, {
      id,
      clientHash: hashOf(input.client),
      from: input.from,
      totalBytes,
      files: input.files.map((file) => ({
        name: file.name,
        size: file.size,
        contentType: file.type || 'application/octet-stream',
      })),
    })
    return null
  })
  if (refusal) {
    return refusal
  }
  const store = getObjectStore()
  try {
    // Wait for every write before cleanup; a late put must not recreate a deleted prefix.
    const writes = await Promise.allSettled(
      input.files.map(async (file, index) =>
        store.put(
          `${prefixOf(id)}${index}`,
          new Uint8Array(await file.arrayBuffer()),
          file.type || 'application/octet-stream',
        ),
      ),
    )
    const failed = writes.find((write) => write.status === 'rejected')
    if (failed?.status === 'rejected') {
      throw failed.reason instanceof Error
        ? failed.reason
        : new Error('A pending import file could not be stored', { cause: failed.reason })
    }
  } catch (error) {
    // Keep the reservation until cleanup succeeds, and make failed uploads sweepable at once.
    await PendingImport.update({ id }, { createdAt: new Date(0) })
    await cleanPendingImport(id).catch((error: unknown) => {
      log.warn('Pending import cleanup deferred', {
        errorName: error instanceof Error ? error.name : 'unknown',
      })
    })
    throw error
  }
  return id
}

/** Both expired holds and completed claims may have bytes still waiting for deletion. */
const CLEANABLE = `("claimedAt" IS NULL AND "createdAt" <= ${EXPIRY}) OR ("claimedAt" IS NOT NULL AND ("cleanedAt" IS NULL OR "claimedQuoteId" IS NULL OR "claimedWorkspaceId" IS NULL))`

/** Keep the cleanup record (and byte reservation) until deletion has actually succeeded. */
const cleanPendingImport = async (id: string): Promise<void> => {
  const db = await getDb()
  // First commit attachment relocations. Only then may the original source prefix be deleted:
  // if deletion succeeds but its transaction is interrupted, attachments still name durable copies.
  await db.transaction(async (manager) => {
    const row = await manager
      .createQueryBuilder(PendingImport, 'pending')
      .where('"id" = :id', { id })
      .andWhere(`(${CLEANABLE})`)
      .setLock('pessimistic_write')
      .setOnLocked('skip_locked')
      .getOne()
    if (!row?.claimedQuoteId || !row.claimedWorkspaceId) {
      return
    }
    const attached = await manager
      .createQueryBuilder(QuoteFile, 'file')
      .where('file.quoteId = :quoteId AND LEFT(file.storageKey, :length) = :prefix', {
        quoteId: row.claimedQuoteId,
        prefix: prefixOf(id),
        length: prefixOf(id).length,
      })
      .setLock('pessimistic_write')
      .getMany()
    const store = getObjectStore()
    const sources = await manager
      .createQueryBuilder(PartArtifact, 'artifact')
      .innerJoinAndSelect('artifact.part', 'part')
      .innerJoin('part.revision', 'revision')
      .where('revision.quoteId = :quoteId AND LEFT(artifact.storageKey, :length) = :prefix', {
        quoteId: row.claimedQuoteId,
        prefix: prefixOf(id),
        length: prefixOf(id).length,
      })
      .setLock('pessimistic_write', undefined, ['artifact'])
      .getMany()
    for (const artifact of sources) {
      const bytes = await store.get(artifact.storageKey)
      if (!bytes) {
        throw new Error('A pending CAD source has lost its bytes.')
      }
      const storageKey = artifactKey(
        row.claimedWorkspaceId,
        artifact.partId,
        'source',
        artifact.part.sourceFilename ?? 'part',
      )
      await store.put(storageKey, bytes, artifact.contentType)
      await manager.update(PartArtifact, { id: artifact.id }, { storageKey })
    }
    for (const file of attached) {
      const bytes = await store.get(file.storageKey)
      if (!bytes) {
        throw new Error('A pending attachment has lost its source.')
      }
      const storageKey = `${quotePrefix(row.claimedWorkspaceId, row.claimedQuoteId)}files/${file.id}`
      await store.put(storageKey, bytes, file.previewType ?? 'application/octet-stream')
      await manager.update(QuoteFile, { id: file.id }, { storageKey })
    }
  })
  await db.transaction(async (manager) => {
    const row = await manager
      .createQueryBuilder(PendingImport, 'pending')
      .where('"id" = :id', { id })
      .andWhere(`(${CLEANABLE})`)
      .setLock('pessimistic_write')
      .setOnLocked('skip_locked')
      .getOne()
    if (!row) {
      return
    }
    // A competing relocation may have held the row during the first phase. Never remove a
    // source still referenced by an attachment; the next sweep will finish that relocation.
    if (
      row.claimedQuoteId &&
      (await manager
        .createQueryBuilder(QuoteFile, 'file')
        .where('file.quoteId = :quoteId AND LEFT(file.storageKey, :length) = :prefix', {
          quoteId: row.claimedQuoteId,
          prefix: prefixOf(id),
          length: prefixOf(id).length,
        })
        .getExists())
    ) {
      return
    }
    if (
      row.claimedQuoteId &&
      (await manager
        .createQueryBuilder(PartArtifact, 'artifact')
        .innerJoin('artifact.part', 'part')
        .innerJoin('part.revision', 'revision')
        .where('revision.quoteId = :quoteId AND LEFT(artifact.storageKey, :length) = :prefix', {
          quoteId: row.claimedQuoteId,
          prefix: prefixOf(id),
          length: prefixOf(id).length,
        })
        .getExists())
    ) {
      return
    }
    await getObjectStore().deletePrefix(prefixOf(id))
    if (row.claimedQuoteId && row.claimedWorkspaceId) {
      await manager.update(PendingImport, { id }, { totalBytes: 0, cleanedAt: () => 'now()' })
    } else {
      await manager.delete(PendingImport, { id })
    }
  })
}

/** Sweep a bounded batch; another sweep can skip rows already being cleaned or claimed. */
export const sweepPendingImports = async (): Promise<void> => {
  await getDb()
  const rows = await PendingImport.createQueryBuilder()
    .select(['PendingImport.id'])
    .where(CLEANABLE)
    .orderBy('"createdAt"', 'ASC')
    .take(100)
    .getMany()
  for (const { id } of rows) {
    await cleanPendingImport(id).catch((error: unknown) => {
      log.warn('Pending import cleanup deferred', {
        errorName: error instanceof Error ? error.name : 'unknown',
      })
    })
  }
}

/** All reserved bytes, including claims whose pending source files have not been deleted yet. */
export const pendingImportBytes = async (manager?: EntityManager): Promise<number> => {
  const db = manager ?? (await getDb()).manager
  const rows = await db.query<Array<{ bytes: string }>>(
    `SELECT COALESCE(SUM("totalBytes"), 0) AS "bytes" FROM "pending_imports" WHERE "totalBytes" > 0`,
  )
  // An aggregate without GROUP BY answers exactly one row.
  return Number(rows[0]!.bytes)
}

/** Claimed by this workspace before: its quote; a deleted destination is no longer reachable. */
const claimedBefore = async (
  workspaceId: string,
  id: string,
): Promise<{ claimedQuoteId: string } | 'not_found'> => {
  const earlier = await PendingImport.findOne({ where: { id, claimedWorkspaceId: workspaceId } })
  if (!earlier) {
    return 'not_found'
  }
  return earlier.claimedQuoteId ? { claimedQuoteId: earlier.claimedQuoteId } : 'not_found'
}

/**
 * The import, unclaimed and unexpired; or, claimed by this workspace before, its quote
 * (`claimedBefore`). Unknown, expired, or claimed by another workspace: `not_found`.
 */
const openImport = async (
  workspaceId: string,
  id: string,
): Promise<{ open: PendingImport } | { claimedQuoteId: string } | 'not_found' | 'in_progress'> => {
  if (!PENDING_IMPORT_ID.test(id)) {
    return 'not_found'
  }
  await getDb()
  const open = await PendingImport.createQueryBuilder()
    .where(`"id" = :id AND "claimedAt" IS NULL AND "createdAt" > ${EXPIRY}`, { id })
    .getOne()
  return open ? { open } : claimedBefore(workspaceId, id)
}

/** A pending import as the importer shows it. Reading it claims nothing. */
export const readPendingImport = async (
  auth: RequestWorkspace,
  id: string,
): Promise<PendingImportView | { claimedQuoteId: string } | 'not_found' | 'in_progress'> => {
  const found = await openImport(auth.workspace.id, id)
  if (typeof found === 'string' || 'claimedQuoteId' in found) {
    return found
  }
  const { open } = found
  if (!open.from) {
    throw new Error('A pending import has no sender.')
  }
  const { sender, customerId } = await senderOf(auth.workspace.id, open.from)
  return {
    id: open.id,
    from: open.from,
    createdAt: open.createdAt.toISOString(),
    files: open.files.map((file, index) => ({
      index,
      ...file,
      kind: isCadFile(file) ? 'part' : 'file',
    })),
    sender: {
      email: sender.email,
      firstName: sender.firstName,
      lastName: sender.lastName,
      companyName: sender.companyName,
    },
    customerId,
  }
}

/**
 * Files that did not go in. A committed claim lets cleanup delete every held file, the only copy, so
 * a claim with one is refused instead: the hold stays to try again, or to import without the file.
 */
const notImported = (
  failed: ReadonlyArray<{ name: string; error: string; status?: ImportRefusal['status'] }>,
): ImportRefusal => ({
  status: failed[0]?.status ?? 500,
  error: 'file_not_imported',
  message: failed.map(({ name, error }) => `${name}: ${error}`).join(' '),
})

/**
 * Prepare the unmetered Engine uploads without holding a database connection, then commit the
 * destination quote, its files/parts and the claim together. Competing preparations can only
 * produce one local import. A process stopped before commit leaves the original hold claimable;
 * a process stopped after commit leaves its quote and a cleanup record for the next sweep.
 */
export const claimPendingImport = async (
  auth: RequestWorkspace,
  id: string,
  options: unknown,
): Promise<ImportResult | ImportRefusal | 'not_found' | 'in_progress'> => {
  const found = await openImport(auth.workspace.id, id)
  if (typeof found === 'string') {
    return found
  }
  if ('claimedQuoteId' in found) {
    return { quoteId: found.claimedQuoteId, files: [] }
  }
  const { from, files } = found.open
  const read = optionsFromJson(options, files)
  if ('status' in read) {
    return read
  }
  const plan = await planImport(auth, { from, files, options: read })
  if ('status' in plan) {
    return plan
  }
  const store = getObjectStore()
  const sourceFiles = await Promise.all(
    files.map(async (file, index) => {
      const bytes = await store.get(`${prefixOf(id)}${index}`)
      return bytes ? new File([new Uint8Array(bytes)], file.name, { type: file.contentType }) : null
    }),
  )
  if (sourceFiles.some((file) => file === null)) {
    // Another claim may have committed and cleaned the hold between our read and download.
    const earlier = await openImport(auth.workspace.id, id)
    if (typeof earlier === 'string') {
      return earlier
    }
    if ('claimedQuoteId' in earlier) {
      return { quoteId: earlier.claimedQuoteId, files: [] }
    }
    throw new Error('A pending import has lost a source file.')
  }
  const prepared = await prepareImportFiles(
    auth,
    plan,
    sourceFiles.filter((file) => file !== null),
  )
  const unprepared = prepared.flatMap((file) =>
    'error' in file ? [{ name: file.file.name, error: file.error, status: file.status }] : [],
  )
  if (unprepared.length > 0) {
    return notImported(unprepared)
  }
  const result = await refusingTransaction<
    ImportResult | ImportRefusal | 'not_found' | 'in_progress',
    ImportRefusal
  >(await getDb(), async (manager, refuse) => {
    const row = await manager
      .createQueryBuilder(PendingImport, 'pending')
      .where('"id" = :id', { id })
      .setLock('pessimistic_write')
      .setOnLocked('skip_locked')
      .getOne()
    if (!row) {
      return (await manager.existsBy(PendingImport, { id })) ? 'in_progress' : 'not_found'
    }
    if (row.claimedWorkspaceId) {
      return row.claimedWorkspaceId === auth.workspace.id && row.claimedQuoteId
        ? { quoteId: row.claimedQuoteId, files: [] }
        : 'not_found'
    }
    // Recheck expiry after preparation, using the database clock just like reads and sweeps.
    const [unexpired] = await manager.query<Array<{ id: string }>>(
      `SELECT "id" FROM "pending_imports" WHERE "id" = $1 AND "createdAt" > ${EXPIRY}`,
      [id],
    )
    if (unexpired === undefined) {
      return 'not_found'
    }
    const quoteId = await importQuote(auth, plan, manager)
    if (typeof quoteId !== 'string') {
      return quoteId
    }
    const imported = await persistImportFiles(auth, quoteId, prepared, manager, prefixOf(id))
    const unpersisted = imported.files.flatMap(({ name, error }) =>
      error ? [{ name, error }] : [],
    )
    if (unpersisted.length > 0) {
      return refuse(notImported(unpersisted))
    }
    await manager.update(
      PendingImport,
      { id },
      {
        claimedWorkspaceId: auth.workspace.id,
        claimedQuoteId: quoteId,
        claimedAt: () => 'now()',
        clientHash: null,
      },
    )
    return imported
  })
  if (typeof result !== 'string' && !('status' in result)) {
    // The import has committed. A storage outage must not turn its successful response into a
    // refusal: the reserved bytes and cleanup row survive for the next sweep.
    await cleanPendingImport(id).catch((error: unknown) => {
      log.warn('Pending import cleanup deferred', {
        errorName: error instanceof Error ? error.name : 'unknown',
      })
    })
  }
  return result
}
