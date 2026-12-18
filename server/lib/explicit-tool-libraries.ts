import { createHash, randomUUID } from 'node:crypto'
import { In, IsNull, type EntityManager } from 'typeorm'
import type { ExplicitToolLibrarySummary } from '../../src/api'
import { formatSize } from '../../src/common/file-size'
import { getDb } from '../data/db'
import { violatedConstraint } from '../data/pg-errors'
import { ExplicitToolLibrary } from '../data/entities/explicit-tool-library'
import { ExplicitToolLibraryVersion } from '../data/entities/explicit-tool-library-version'
import { ImplicitToolLibrary } from '../data/entities/implicit-tool-library'
import { failure, log } from '../log'
import { filenameStem } from './purchase-orders'
import { clearProcessesUsing, type UsedByProcesses } from './process-usage'
import { getObjectStore } from './storage'
import { isRecord } from '../../src/common/is-record'

/**
 * A workspace's explicit tool libraries: uploaded Fusion libraries, listed and named beside the
 * implicit ones. Each file uploaded for one is a numbered version of its own, kept in this app's
 * object store minified and never changed, so a crib naming a version is planned with the same
 * tools however the library moves on. Deleting a library is a soft delete. Every query is scoped to
 * the workspace; a version through its library's.
 *
 * Known limits: until crib entries carry presets, library tools run at the chart's feeds and
 * speeds; the shop's tool geometry is planned, not its presets.
 */

/**
 * The largest library kept, minified: 64 MiB. The Engine's figure (`MAX_TOOL_LIBRARY_BYTES` in
 * its contracts), which this app does not depend on.
 */
export const MAX_TOOL_LIBRARY_BYTES = 64 * 1024 * 1024

/**
 * The largest file taken as uploaded, before it is minified: vendors' exports run 28–56 MB with
 * their indentation and minify to about 45% of that. The same cap as a CAD upload.
 */
export const MAX_TOOL_LIBRARY_UPLOAD_BYTES = 100_000_000

/** A library as listed: its latest version, and every version's id, number and tool count. */
export const toExplicitToolLibrarySummary = (
  library: ExplicitToolLibrary,
  versions: ReadonlyArray<ExplicitToolLibraryVersion>,
): ExplicitToolLibrarySummary => {
  const sorted = [...versions].sort((a, b) => a.number - b.number)
  const latest = sorted[sorted.length - 1]!
  return {
    id: library.id,
    name: library.name,
    deleted: library.deletedAt !== null,
    latest: {
      id: latest.id,
      number: latest.number,
      filename: latest.filename,
      sizeBytes: latest.sizeBytes,
      toolCount: latest.toolCount,
      createdAt: latest.createdAt.toISOString(),
    },
    versions: sorted.map(({ id, number, toolCount }) => ({ id, number, toolCount })),
  }
}

/** A Fusion library ready to store: its minified bytes, their hash, and how many tools it holds. */
export interface ParsedToolLibrary {
  bytes: Uint8Array
  sha256: string
  toolCount: number
}

/** Why a file was refused, and the status to answer with. */
export interface ToolLibraryRefusal {
  refused: 'invalid_tool_library' | 'tool_library_too_large'
  message: string
  status: 400 | 413
}

const INVALID = (message: string): ToolLibraryRefusal => ({
  refused: 'invalid_tool_library',
  message,
  status: 400,
})

/**
 * A Fusion tool library from the file uploaded: JSON whose outer shape is an object with a `data`
 * array of objects — the entries Fusion calls tools. Nothing inside an entry is judged here. Stored
 * minified (`JSON.stringify` of what was parsed, nothing else changed: its presets are kept, though
 * this app sends no preset map, so the kernel reads none and cuts at the chart's feeds and speeds),
 * and refused past {@link MAX_TOOL_LIBRARY_BYTES} once minified.
 *
 * Vendors' files run to tens of megabytes, so each form is let go as soon as the next is made: the
 * file is decoded once, and neither its text nor what it parsed to is held past the step that
 * needs it.
 */
export const parseFusionLibrary = async (
  file: Blob,
): Promise<ParsedToolLibrary | ToolLibraryRefusal> => {
  const read = await minifiedLibrary(file)
  if ('refused' in read) {
    return read
  }
  if (Buffer.byteLength(read.minified) > MAX_TOOL_LIBRARY_BYTES) {
    return {
      refused: 'tool_library_too_large',
      message: `That library is larger than ${formatSize(MAX_TOOL_LIBRARY_BYTES)}.`,
      status: 413,
    }
  }
  const bytes = Buffer.from(read.minified, 'utf8')
  return {
    bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    toolCount: read.toolCount,
  }
}

/**
 * The file parsed, checked and minified. Its own step so that what it parsed to is let go when it
 * returns, before the bytes are made.
 */
const minifiedLibrary = async (
  file: Blob,
): Promise<{ minified: string; toolCount: number } | ToolLibraryRefusal> => {
  let parsed: unknown
  try {
    parsed = JSON.parse(await file.text())
  } catch (_error) {
    return INVALID('That file is not JSON. Export the library from Fusion as JSON.')
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.data) || !parsed.data.every(isRecord)) {
    return INVALID(
      'That file is not a Fusion tool library. Export the library from Fusion as JSON.',
    )
  }
  return { minified: JSON.stringify(parsed), toolCount: parsed.data.length }
}

/**
 * How many libraries are parsed at once in this process: one. Parsing holds the raw text, the parsed
 * tree and the minified buffer together, and a file of many tiny entries can take over a gigabyte of
 * heap before the {@link MAX_TOOL_LIBRARY_BYTES} check refuses it. One at a time bounds that to one.
 */
export const PARSE_SLOTS = 1

/** How long an upload waits for a parse slot before it is told to try again. */
export const PARSE_WAIT_MS = 30_000

let parsing = 0
const waiting: Array<() => void> = []

/**
 * Run `work` in one of the {@link PARSE_SLOTS}, waiting up to {@link PARSE_WAIT_MS} for one to come
 * free, or answer `busy` without running it. A slot freed goes straight to the longest waiter.
 */
export const withParseSlot = async <T>(work: () => Promise<T>): Promise<T | 'busy'> => {
  if (parsing < PARSE_SLOTS) {
    parsing += 1
  } else {
    const admitted = await new Promise<boolean>((resolve) => {
      const wake = () => {
        clearTimeout(timer)
        resolve(true)
      }
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(wake), 1)
        resolve(false)
      }, PARSE_WAIT_MS)
      waiting.push(wake)
    })
    if (!admitted) {
      return 'busy'
    }
  }
  try {
    return await work()
  } finally {
    const next = waiting.shift()
    if (next) {
      next()
    } else {
      parsing -= 1
    }
  }
}

export const isToolLibraryRefusal = (value: unknown): value is ToolLibraryRefusal =>
  isRecord(value) && 'refused' in value

/**
 * Where one version's file is kept: under the workspace and the library, named by the version's id,
 * made before the file is written. No two versions share a key, and none is ever written again.
 */
const versionKey = (workspaceId: string, libraryId: string, versionId: string): string =>
  `orgs/${workspaceId}/tool-libraries/${libraryId}/${versionId}.json`

/** The uploaded file's name as it is kept: its basename, safe characters only, ending `.json`. */
export const toolLibraryFilename = (name: string): string =>
  `${filenameStem(name, /\.json$/i) ?? 'tool-library'}.json`

const repository = async () => (await getDb()).getRepository(ExplicitToolLibrary)
const versionRepository = async () => (await getDb()).getRepository(ExplicitToolLibraryVersion)

const isDuplicate = (error: unknown): boolean => violatedConstraint(error, '23505') !== null

/**
 * A file whose row was refused, taken back. A failure here is said in a warning — the library's
 * prefix and the error's name alone — and never stands in for the refusal it follows.
 */
const takeBack = async (workspaceId: string, libraryId: string, s3Key: string): Promise<void> => {
  try {
    await getObjectStore().delete(s3Key)
  } catch (error) {
    log.warn('Taking back a refused tool library file failed', {
      prefix: `orgs/${workspaceId}/tool-libraries/${libraryId}/`,
      ...failure(error),
    })
  }
}

/**
 * Whether one of the workspace's tool libraries of either kind already has this name — but
 * `except`, the library being renamed. Names are unique across both kinds, so a name says which
 * library it is; a deleted explicit library's name is free. Each table's own unique index guards it
 * against a race of its kind; across kinds this check is it.
 */
export const toolLibraryNameTaken = async (
  workspaceId: string,
  name: string,
  except?: { kind: 'implicit' | 'explicit'; id: string },
  manager?: EntityManager,
): Promise<boolean> => {
  const db = manager ?? (await getDb())
  const [implicit, explicit] = await Promise.all([
    db
      .getRepository(ImplicitToolLibrary)
      .findOne({ select: { id: true }, where: { workspaceId, name } }),
    db.getRepository(ExplicitToolLibrary).findOne({
      select: { id: true },
      where: { workspaceId, name, deletedAt: IsNull() },
    }),
  ])
  const other = (kind: 'implicit' | 'explicit', row: { id: string } | null) =>
    row !== null && !(except?.kind === kind && except.id === row.id)
  return other('implicit', implicit) || other('explicit', explicit)
}

/**
 * `name`, or — where one of the workspace's tool libraries of either kind has it — the first of
 * "`name` 2", "`name` 3", … none has: a name to give a library the app makes itself.
 */
export const freeToolLibraryName = async (
  workspaceId: string,
  name: string,
  manager?: EntityManager,
): Promise<string> => {
  let candidate = name
  for (
    let suffix = 2;
    await toolLibraryNameTaken(workspaceId, candidate, undefined, manager);
    suffix += 1
  ) {
    candidate = `${name} ${suffix}`
  }
  return candidate
}

/**
 * The workspace's libraries by name, each with its versions — the deleted ones too, flagged, so a
 * crib naming a version of one can still say what it is.
 */
export const listExplicitToolLibraries = async (
  workspaceId: string,
): Promise<Array<ExplicitToolLibrarySummary>> =>
  (
    await (
      await repository()
    ).find({
      where: { workspaceId },
      relations: { versions: true },
      order: { name: 'ASC' },
    })
  ).map((library) => toExplicitToolLibrarySummary(library, library.versions))

/**
 * One of the workspace's libraries as listed, deleted or not; null when it is not the workspace's.
 */
const summaryOf = async (
  workspaceId: string,
  id: string,
): Promise<ExplicitToolLibrarySummary | 'not_found'> => {
  const library = await (
    await repository()
  ).findOne({ where: { id, workspaceId }, relations: { versions: true } })
  return library ? toExplicitToolLibrarySummary(library, library.versions) : 'not_found'
}

/** The columns of a version made from a file. */
const versionColumns = (filename: string, library: ParsedToolLibrary) => ({
  filename: toolLibraryFilename(filename),
  sha256: library.sha256,
  sizeBytes: library.bytes.byteLength,
  toolCount: library.toolCount,
})

export type ExplicitFailure = 'not_found' | 'duplicate_name'

/**
 * A new library from a file, its version 1: the file stored first, then the library and its version
 * recorded together; a refused record takes the file back.
 */
export const createExplicitToolLibrary = async (
  workspaceId: string,
  name: string,
  filename: string,
  library: ParsedToolLibrary,
): Promise<ExplicitToolLibrarySummary | ExplicitFailure> => {
  if (await toolLibraryNameTaken(workspaceId, name)) {
    return 'duplicate_name'
  }
  const libraryId = randomUUID()
  const versionId = randomUUID()
  const s3Key = versionKey(workspaceId, libraryId, versionId)
  await getObjectStore().put(s3Key, library.bytes, 'application/json')
  try {
    return await (
      await getDb()
    ).transaction(async (manager) => {
      const row = await manager.save(
        manager.create(ExplicitToolLibrary, { id: libraryId, workspaceId, name, deletedAt: null }),
      )
      const version = await manager.save(
        manager.create(ExplicitToolLibraryVersion, {
          id: versionId,
          libraryId,
          number: 1,
          s3Key,
          ...versionColumns(filename, library),
        }),
      )
      return toExplicitToolLibrarySummary(row, [version])
    })
  } catch (error) {
    // Accepted limit: had the database committed yet answered a failure, this removes a real row's file.
    await takeBack(workspaceId, libraryId, s3Key)
    if (isDuplicate(error)) {
      return 'duplicate_name'
    }
    throw error
  }
}

/**
 * A new version of a library from a file: numbered one past its latest, its file stored under a key
 * of its own first. A file identical to the latest version's is refused `same_file`. Of two uploads
 * at once, the unique number refuses the second `library_changed`, which takes its own file back.
 * No version before it is touched: the parts naming them keep them.
 */
export const addExplicitToolLibraryVersion = async (
  workspaceId: string,
  id: string,
  filename: string,
  library: ParsedToolLibrary,
): Promise<ExplicitToolLibrarySummary | 'not_found' | 'same_file' | 'library_changed'> => {
  const live = await (
    await repository()
  ).findOne({ select: { id: true }, where: { id, workspaceId, deletedAt: IsNull() } })
  if (!live) {
    return 'not_found'
  }
  const versions = await versionRepository()
  const latest = await versions.findOne({
    select: { number: true, sha256: true },
    where: { libraryId: id },
    order: { number: 'DESC' },
  })
  if (latest?.sha256 === library.sha256) {
    return 'same_file'
  }
  const versionId = randomUUID()
  const s3Key = versionKey(workspaceId, id, versionId)
  await getObjectStore().put(s3Key, library.bytes, 'application/json')
  try {
    await versions.insert({
      id: versionId,
      libraryId: id,
      number: (latest?.number ?? 0) + 1,
      s3Key,
      ...versionColumns(filename, library),
    })
  } catch (error) {
    // Accepted limit: had the database committed yet answered a failure, this removes a real row's file.
    await takeBack(workspaceId, id, s3Key)
    if (isDuplicate(error)) {
      return 'library_changed'
    }
    throw error
  }
  return summaryOf(workspaceId, id)
}

/**
 * The library renamed: its name alone written, the workspace's other names of either kind left
 * free.
 */
export const renameExplicitToolLibrary = async (
  workspaceId: string,
  id: string,
  name: string,
): Promise<ExplicitToolLibrarySummary | ExplicitFailure> => {
  if (await toolLibraryNameTaken(workspaceId, name, { kind: 'explicit', id })) {
    return 'duplicate_name'
  }
  try {
    const { affected } = await (
      await repository()
    ).update({ id, workspaceId, deletedAt: IsNull() }, { name })
    if (affected === undefined || affected === 0) {
      return 'not_found'
    }
  } catch (error) {
    if (isDuplicate(error)) {
      return 'duplicate_name'
    }
    throw error
  }
  return summaryOf(workspaceId, id)
}

/**
 * Delete a library: a soft delete. It is offered no more and its name is free, but its versions and
 * their files stay, so a part whose crib names one is planned with it until that crib is changed.
 * One already deleted is not found. One a process's crib names, at any of its versions, is deleted
 * only with those processes, in one transaction, where the shop confirmed every one of them
 * (`deleteProcesses`, the ids it was shown); else they are answered (`clearProcessesUsing`).
 */
export const deleteExplicitToolLibrary = async (
  workspaceId: string,
  id: string,
  deleteProcesses: ReadonlyArray<string> = [],
): Promise<true | 'not_found' | UsedByProcesses> =>
  (await getDb()).transaction(async (manager) => {
    const live = { id, workspaceId, deletedAt: IsNull() }
    const library = await manager.findOne(ExplicitToolLibrary, {
      where: live,
      relations: { versions: true },
    })
    if (!library) {
      return 'not_found'
    }
    const versionIds = library.versions.map((version) => version.id)
    const used = await clearProcessesUsing(
      manager,
      workspaceId,
      { kind: 'explicitLibrary', versionIds },
      deleteProcesses,
    )
    if (used) {
      return used
    }
    const { affected } = await manager.update(ExplicitToolLibrary, live, { deletedAt: new Date() })
    return affected !== undefined && affected !== 0 ? true : 'not_found'
  })

/**
 * A version a crib names, as resolved against the workspace: its library, its name and whether it
 * was deleted, and the version's number and file — what a plan sends Toolpath a copy of.
 */
export interface CribVersion {
  id: string
  libraryId: string
  deleted: boolean
  /** Its library's name. */
  name: string
  number: number
  filename: string
  s3Key: string
}

/**
 * The versions among these ids that are the workspace's, through their libraries — a deleted
 * library's too, which a crib naming it still plans with — by id. Another workspace's id, or one
 * never made, is none. No query for no ids.
 */
export const cribVersions = async (
  workspaceId: string,
  ids: ReadonlyArray<string>,
): Promise<Map<string, CribVersion>> => {
  const unique = [...new Set(ids)]
  if (unique.length === 0) {
    return new Map()
  }
  const rows = await (
    await versionRepository()
  ).find({
    select: {
      id: true,
      libraryId: true,
      number: true,
      filename: true,
      s3Key: true,
      library: { id: true, name: true, deletedAt: true },
    },
    where: { id: In(unique), library: { workspaceId } },
    relations: { library: true },
  })
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        libraryId: row.libraryId,
        deleted: row.library.deletedAt !== null,
        name: row.library.name,
        number: row.number,
        filename: row.filename,
        s3Key: row.s3Key,
      },
    ]),
  )
}
