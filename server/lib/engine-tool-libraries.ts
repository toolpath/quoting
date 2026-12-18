import type { PlanToolLibrary } from '../../src/plan/plan-tool-library'
import { explicitLibraryIds, type ToolCrib } from '@toolpath/quoting/inputs'
import { In, IsNull } from 'typeorm'
import type { ToolLibraryOf } from '../../src/estimate/adapter'
import { getDb } from '../data/db'
import { EngineToolLibrary } from '../data/entities/engine-tool-library'
import { failure, log } from '../log'
import {
  createEngineToolLibrary,
  uploadEngineToolLibrary,
  type EnginePlanToolLibraries,
} from './engine'
import { cribVersions, type CribVersion } from './explicit-tool-libraries'
import { coalesce } from './in-flight'
import { getObjectStore } from './storage'

/*
  An explicit tool library's version goes to Toolpath as a copy of its own (`POST /v1/tool-libraries`),
  made the first time a plan is sent with it and named in every plan's crib after: one live copy per
  version (`engine_tool_libraries`, its partial unique index the guard). Making a copy is unmetered,
  and is done before a send takes its hold, or under it where a send is made behind a look
  (`part-pipeline.ts`). A copy Toolpath refuses — expired
  after 15 days unused, say — is superseded, and the next send makes another. Every query is scoped
  to the workspace; an Engine id is only ever read back against the workspace's own copies.
*/

/** Why a version could not be sent to Toolpath: what is said of it, and what the part's failure says. */
export interface ToolLibraryUnsent {
  /** Its file is gone from this app's store; or it could not be read, made, put or recorded. */
  unsent: 'file_missing' | 'not_sent'
  versionId: string
  message: string
}

/** Why a library a plan names could not be sent, by its name: for a person to try again. */
const notSentWords = (name: string): string =>
  `The tool library “${name}” could not be sent to Toolpath. Try again.`

/** Why a refused library could not be sent, where which one Toolpath refused can't be told. */
export const SOME_LIBRARY_NOT_SENT =
  'A tool library in this part’s tool crib could not be sent to Toolpath. Try again.'

const copies = async () => (await getDb()).getRepository(EngineToolLibrary)

/** The workspace's live copy of a version, if it has one. */
const liveCopy = async (workspaceId: string, versionId: string): Promise<string | null> =>
  (
    await (
      await copies()
    ).findOne({
      select: { engineToolLibraryId: true },
      where: { workspaceId, versionId, supersededAt: IsNull() },
    })
  )?.engineToolLibraryId ?? null

/**
 * A new copy of a version at Toolpath: its file read from the store — before Toolpath is asked, so
 * a file gone makes no library there — a library made, named for the file, the file put there,
 * and the copy recorded. Of two sends making one at once, the first recorded is the live copy, and
 * both are given it: the other's library at Toolpath is never named. Where the copy recorded was
 * superseded before it could be read back, it is recorded once more; never is an id sent that no
 * row holds. Why one could not be made — the store, Toolpath or the record failing included — is
 * an answer, said in a warning by ids and an error's name alone.
 */
const makeCopyNow = async (
  workspaceId: string,
  apiKey: string,
  version: CribVersion,
): Promise<string | ToolLibraryUnsent> => {
  const unsent = (
    reason: ToolLibraryUnsent['unsent'],
    step: 'read' | 'create' | 'upload' | 'record',
    error?: unknown,
  ): ToolLibraryUnsent => {
    log.warn('A tool library version could not be sent to Toolpath', {
      workspaceId,
      versionId: version.id,
      step,
      ...(error === undefined ? {} : failure(error)),
    })
    return {
      unsent: reason,
      versionId: version.id,
      message:
        reason === 'file_missing'
          ? `The tool library “${version.name}” (v${version.number}) has no file in this app’s storage. Upload a new version and update it in the tool crib.`
          : notSentWords(version.name),
    }
  }
  let bytes
  try {
    bytes = await getObjectStore().get(version.s3Key)
  } catch (error) {
    return unsent('not_sent', 'read', error)
  }
  if (!bytes) {
    return unsent('file_missing', 'read')
  }
  const created = await createEngineToolLibrary(apiKey, version.filename)
  if (!created) {
    return unsent('not_sent', 'create')
  }
  if (!(await uploadEngineToolLibrary(created.uploadUrl, bytes))) {
    return unsent('not_sent', 'upload')
  }
  const record = async (): Promise<string | null> => {
    await (
      await copies()
    )
      .createQueryBuilder()
      .insert()
      .values({ workspaceId, versionId: version.id, engineToolLibraryId: created.toolLibraryId })
      .orIgnore()
      .execute()
    return liveCopy(workspaceId, version.id)
  }
  try {
    return (await record()) ?? (await record()) ?? unsent('not_sent', 'record')
  } catch (error) {
    return unsent('not_sent', 'record', error)
  }
}

/** The copies being made in this process, by workspace and version: one at a time for each. */
const making = new Map<string, Promise<string | ToolLibraryUnsent>>()

/**
 * A new copy of a version (`makeCopyNow`), or the one this process is making already: sends at once
 * of the same version share one copy made, and a failed one is forgotten, so the next tries again.
 */
const makeCopy = (
  workspaceId: string,
  apiKey: string,
  version: CribVersion,
): Promise<string | ToolLibraryUnsent> =>
  coalesce(making, `${workspaceId}/${version.id}`, () => makeCopyNow(workspaceId, apiKey, version))

/**
 * Toolpath's id for each version, in their order, as a plan is sent with them: the workspace's live
 * copy of it, or a new one made (`makeCopy`), once for a version named twice — or why one could not
 * be, the first such. A deleted library's version is sent as any other. No query for no versions.
 */
export const resolveEngineToolLibraries = async (
  workspaceId: string,
  apiKey: string,
  versions: ReadonlyArray<CribVersion>,
): Promise<Array<string> | ToolLibraryUnsent> => {
  if (versions.length === 0) {
    return []
  }
  const live = await (
    await copies()
  ).find({
    select: { versionId: true, engineToolLibraryId: true },
    where: {
      workspaceId,
      versionId: In(versions.map((version) => version.id)),
      supersededAt: IsNull(),
    },
  })
  const known = new Map(live.map((copy) => [copy.versionId, copy.engineToolLibraryId]))
  const ids: Array<string> = []
  for (const version of versions) {
    const id = known.get(version.id) ?? (await makeCopy(workspaceId, apiKey, version))
    if (typeof id !== 'string') {
      return id
    }
    known.set(version.id, id)
    ids.push(id)
  }
  return ids
}

/** A crib's Fusion libraries as a plan is sent them. */
export interface CribFusion {
  /** The explicit ids the crib named, as it was read. */
  named: ReadonlyArray<string>
  /** The versions of them that are the workspace's, in the crib's order. */
  versions: ReadonlyArray<CribVersion>
  /** Toolpath's id for each version's copy, in the same order; or why one could not be sent. */
  sent: ReadonlyArray<string> | ToolLibraryUnsent
}

/** Toolpath's ids for the copies a crib's Fusion libraries were sent as; none where one was not. */
export const sentCopies = ({ sent }: CribFusion): ReadonlyArray<string> =>
  'unsent' in sent ? [] : sent

/**
 * The Fusion libraries of several cribs a plan is sent with — its groups of setups', in order — as one: each
 * crib's entries in turn, so a refusal naming one copy finds it (`refusedCopies`), and every copy
 * is superseded where it names none. Each crib once, as the same resolution.
 */
export const joinedFusion = (fusions: ReadonlyArray<CribFusion>): CribFusion => {
  const each = [...new Set(fusions)]
  return {
    named: each.flatMap((fusion) => fusion.named),
    versions: each.flatMap((fusion) => fusion.versions),
    sent: each.flatMap(sentCopies),
  }
}

const sameIds = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index])

/**
 * A crib's Fusion libraries at Toolpath: its explicit entries' versions, as the workspace has them,
 * each with its copy there (`resolveEngineToolLibraries`) — or one of `before`, as it was resolved
 * for the same entries, where the crib names no other. One not the workspace's, or never made, is
 * left out. No query for a crib with no explicit entry.
 */
export const cribFusion = async (
  workspaceId: string,
  apiKey: string,
  crib: ToolCrib,
  before: ReadonlyArray<CribFusion> = [],
): Promise<CribFusion> => {
  const named = explicitLibraryIds(crib)
  const same = before.find((each) => sameIds(each.named, named))
  if (same) {
    return same
  }
  if (named.length === 0) {
    return { named, versions: [], sent: [] }
  }
  const found = await cribVersions(workspaceId, named)
  const versions = named.flatMap((id) => found.get(id) ?? [])
  return { named, versions, sent: await resolveEngineToolLibraries(workspaceId, apiKey, versions) }
}

/** Toolpath's codes for a library copy it can no longer plan with: superseded, and made again. */
export const COPY_REFUSALS: ReadonlySet<string> = new Set([
  'tool_library_expired',
  'tool_library_not_found',
  'tool_library_not_uploaded',
  'tool_library_source_changed',
])

/**
 * Supersede the workspace's live copies of these versions that a plan was sent with and Toolpath
 * refused, so the next send makes new ones. Only those copies: one another send has made since
 * stays live.
 */
export const supersedeEngineToolLibraries = async (
  workspaceId: string,
  versionIds: ReadonlyArray<string>,
  engineToolLibraryIds: ReadonlyArray<string>,
): Promise<void> => {
  if (versionIds.length === 0 || engineToolLibraryIds.length === 0) {
    return
  }
  await (
    await copies()
  ).update(
    {
      workspaceId,
      versionId: In([...versionIds]),
      engineToolLibraryId: In([...engineToolLibraryIds]),
      supersededAt: IsNull(),
    },
    { supersededAt: new Date() },
  )
}

/**
 * Which of the copies sent Toolpath's words name, by its place in the crib: Toolpath names a refused
 * copy by its id. -1 where they name none.
 */
const refusedIndex = (message: string | undefined, fusion: CribFusion): number => {
  const sent = sentCopies(fusion)
  const said = message?.toLowerCase() ?? ''
  return fusion.versions.findIndex((_, index) => {
    const id = sent[index]
    return id !== undefined && said.includes(id.toLowerCase())
  })
}

/**
 * The copies a refusal is of, to supersede (`supersedeEngineToolLibraries`): the one Toolpath's
 * words name, else — naming none — every copy that was sent.
 */
export const refusedCopies = (
  message: string | undefined,
  fusion: CribFusion,
): { versionIds: Array<string>; toolLibraryIds: Array<string> } => {
  const sent = sentCopies(fusion)
  const index = refusedIndex(message, fusion)
  const at = index >= 0 ? [index] : fusion.versions.map((_, each) => each)
  return {
    versionIds: at.flatMap((each) => fusion.versions[each]?.id ?? []),
    toolLibraryIds: at.flatMap((each) => sent[each] ?? []),
  }
}

/**
 * What a plan refused for one of its crib's tool libraries says, by the library's name where
 * Toolpath's words name its copy; undefined for any other refusal. Toolpath's own words name the
 * copy by its id, which means nothing to a person.
 */
export const toolLibraryRefusalWords = (
  code: string | undefined,
  message: string | undefined,
  fusion: CribFusion,
): string | undefined => {
  const tooLarge = code === 'tool_library_too_large'
  if (!code || !(tooLarge || COPY_REFUSALS.has(code))) {
    return undefined
  }
  const version = fusion.versions[refusedIndex(message, fusion)]
  if (tooLarge) {
    return `${version ? `The tool library “${version.name}” (v${version.number})` : 'A tool library in this part’s tool crib'} is larger than Toolpath plans with. Upload a smaller version and update it in the tool crib.`
  }
  return version ? notSentWords(version.name) : SOME_LIBRARY_NOT_SENT
}

/** A copy at Toolpath, read back: its library's name, which version, and how it stands now. */
export interface EngineCopyOf {
  name: string
  version: number
  /** Whether its library has been deleted. */
  deleted: boolean
  /** Its library's latest version. */
  latest: number
}

/**
 * The workspace's copies among these Toolpath ids, read back to their libraries' versions, by
 * Toolpath id — superseded ones too, which plans were made with. Another workspace's id, or none of
 * this app's, is none. No query for no ids.
 */
export const engineToolLibraryVersions = async (
  workspaceId: string,
  engineToolLibraryIds: ReadonlyArray<string>,
): Promise<Map<string, EngineCopyOf>> => {
  const unique = [...new Set(engineToolLibraryIds)]
  if (unique.length === 0) {
    return new Map()
  }
  const rows = await (
    await copies()
  ).find({
    select: {
      id: true,
      engineToolLibraryId: true,
      version: {
        id: true,
        number: true,
        library: { id: true, name: true, deletedAt: true, versions: { id: true, number: true } },
      },
    },
    where: { workspaceId, engineToolLibraryId: In(unique), version: { library: { workspaceId } } },
    relations: { version: { library: { versions: true } } },
  })
  return new Map(
    rows.map(({ engineToolLibraryId, version }) => [
      engineToolLibraryId,
      {
        name: version.library.name,
        version: version.number,
        deleted: version.library.deletedAt !== null,
        latest: Math.max(version.number, ...version.library.versions.map((each) => each.number)),
      },
    ]),
  )
}

/** What a library a plan names is called where this app has no record of it. */
export const UNKNOWN_LIBRARY = 'Uploaded library'

/**
 * The plan's uploaded tool libraries as the page reads them, in Toolpath's order: each read back to
 * the workspace's library and version (`engineToolLibraryVersions`), how many of the plan's tools
 * came from it, and how the library stands now. One this app has no record of is {@link
 * UNKNOWN_LIBRARY}, never an error. A library Toolpath lists twice is two lines, each with the
 * library's count.
 */
export const planToolLibraries = async (
  workspaceId: string,
  { reports, fromLibrary }: EnginePlanToolLibraries,
): Promise<Array<PlanToolLibrary>> => {
  const known = await engineToolLibraryVersions(
    workspaceId,
    reports.map((report) => report.toolLibraryId),
  )
  const sources = [...fromLibrary.values()]
  return reports.map(({ toolLibraryId }) => {
    const copy = known.get(toolLibraryId)
    return {
      name: copy?.name ?? UNKNOWN_LIBRARY,
      version: copy?.version ?? null,
      used: sources.filter((source) => source === toolLibraryId).length,
      deleted: copy?.deleted ?? false,
      newerVersion: copy && copy.latest > copy.version ? copy.latest : null,
    }
  })
}

/**
 * The library each Fusion library tool of the plan came from, by key (its `source`). `libraries`
 * are `reports` read back (`planToolLibraries`), in the same order; a library the plan's reports do
 * not list is {@link UNKNOWN_LIBRARY}.
 */
export const toolLibraryLabels = (
  { reports, fromLibrary }: EnginePlanToolLibraries,
  libraries: ReadonlyArray<Pick<PlanToolLibrary, 'name' | 'version'>>,
): Map<string, ToolLibraryOf> => {
  const byId = new Map<string, ToolLibraryOf>()
  reports.forEach(({ toolLibraryId }, index) => {
    const library = libraries[index]
    if (library && !byId.has(toolLibraryId)) {
      byId.set(toolLibraryId, { name: library.name, version: library.version })
    }
  })
  return new Map(
    [...fromLibrary].map(([key, toolLibraryId]) => [
      key,
      byId.get(toolLibraryId) ?? { name: UNKNOWN_LIBRARY, version: null },
    ]),
  )
}
