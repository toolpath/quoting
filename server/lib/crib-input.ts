import {
  explicitLibraryIds,
  implicitLibraryIds,
  isToolLibraryKind,
  keptEntries,
  MAX_CRIB_LIBRARIES,
  normalizeCrib,
  type ToolCrib,
  type ToolCribEntry,
} from '@toolpath/quoting/inputs'
import { sameJson } from '@toolpath/plan'
import { isRecord } from '../../src/common/is-record'
import { bodyId } from '../routes/http'
import { cribVersions } from './explicit-tool-libraries'
import { implicitToolLibraries } from './profiles'
import { refuse, type Refusal } from './refusal'

/*
  A tool crib as a body sends it, checked against the workspace: one sequence for a part's upload,
  the crib Apply holds on the Plan page and a process's crib. Each states how it treats the crib as
  saved, a library named twice and a crib left empty (`CribRules`).
*/

export const UNKNOWN_LIBRARY = refuse(
  'unknown_tool_library',
  'One of those tool libraries no longer exists.',
  'toolCrib',
)
/**
 * The most crib entries a request is read with, refused before anything is looked up: room for a
 * crib saved longer than `MAX_CRIB_LIBRARIES`, and for entries dropped, but not an unbounded lookup.
 */
export const MAX_CRIB_ENTRIES = 4 * MAX_CRIB_LIBRARIES
export const TOO_MANY_LIBRARIES = refuse(
  'too_many_tool_libraries',
  `Choose at most ${MAX_CRIB_LIBRARIES} tool libraries.`,
  'toolCrib',
)
export const MISSING_LIBRARY = refuse(
  'missing_tool_library',
  'Choose at least one tool library.',
  'toolCrib',
)

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})

/**
 * A crib's entries from a body, each its kind and id — null for an entry that names no library —
 * or `TOO_MANY_LIBRARIES` where there are more than `MAX_CRIB_ENTRIES`, before anything is looked
 * up. Anything not a list is none.
 */
export const cribEntries = (value: unknown): Array<ToolCribEntry | null> | Refusal => {
  const entries = Array.isArray(value) ? value : []
  if (entries.length > MAX_CRIB_ENTRIES) {
    return TOO_MANY_LIBRARIES
  }
  return entries.map((entry: unknown) => {
    const { kind, id } = record(entry)
    const valid = bodyId(id)
    return isToolLibraryKind(kind) && valid ? { kind, id: valid } : null
  })
}

/** A crib entry kept, and the library it is of: an explicit entry names one of its versions. */
interface LiveEntry {
  entry: ToolCribEntry
  library: string
}

/**
 * A changed crib's entries that name a library the workspace has and has not deleted, in their
 * order: an implicit library of the workspace's, or a version of one of its explicit libraries not
 * deleted. One that does not, but is in the crib as saved (`saved`), is dropped without a word: its
 * library was deleted since it was chosen. Any other is refused, as null — another workspace's id
 * among them, which reads as one never made. The rule is `keptEntries`, which the crib picker keeps
 * by too.
 */
const liveEntries = async (
  workspaceId: string,
  entries: ReadonlyArray<ToolCribEntry>,
  saved: ToolCrib,
): Promise<Array<LiveEntry> | null> => {
  const implicit = await implicitToolLibraries.findMany(workspaceId, implicitLibraryIds(entries))
  const versions = await cribVersions(workspaceId, explicitLibraryIds(entries))
  const libraryOf = (entry: ToolCribEntry): string | null => {
    if (entry.kind === 'implicit') {
      return implicit.has(entry.id) ? entry.id : null
    }
    const version = versions.get(entry.id)
    return version && !version.deleted ? version.libraryId : null
  }
  const { kept, refused } = keptEntries(entries, (entry) => libraryOf(entry) !== null, saved)
  return refused
    ? null
    : kept.flatMap((entry) => {
        const library = libraryOf(entry)
        return library === null ? [] : [{ entry, library }]
      })
}

/** Whether two entries are of one library: the same entry twice, or two versions of a library. */
const hasRepeats = (entries: ReadonlyArray<LiveEntry>): boolean =>
  new Set(entries.map(({ library }) => library)).size !== entries.length

/** Each library at its first place alone. */
const firstOfEach = (entries: ReadonlyArray<LiveEntry>): Array<LiveEntry> =>
  entries.filter(
    ({ library }, index) => entries.findIndex((each) => each.library === library) === index,
  )

/** How a caller's crib is kept, where the callers differ. */
export interface CribRules {
  /**
   * The crib as saved: an entry of it whose library has since been deleted is dropped, where a
   * new one is refused. None (`[]`) for a crib with nothing saved.
   */
  saved: ToolCrib
  /**
   * `stands`: a crib sent as saved is kept as saved, unchecked — though it names a deleted library
   * or is longer than a crib may be now. `checked`: it is checked as any other.
   */
  unchanged: 'stands' | 'checked'
  /**
   * A library named twice — two versions of one included: `first` keeps it at its first place;
   * `refuse` refuses the crib (`UNKNOWN_LIBRARY`).
   */
  repeats: 'first' | 'refuse'
  /** A crib with nothing left: `allow` keeps it empty; `refuse` refuses it (`MISSING_LIBRARY`). */
  empty: 'allow' | 'refuse'
}

/**
 * The crib kept from `entries` (from `cribEntries`): an entry naming no library refused
 * (`UNKNOWN_LIBRARY`); each entry a library of the workspace's (`liveEntries`); repeats and an
 * empty crib as `rules` say; at most `MAX_CRIB_LIBRARIES` (`TOO_MANY_LIBRARIES`), counted as kept;
 * and explicit libraries first (`normalizeCrib`).
 */
export const parseCrib = async (
  workspaceId: string,
  entries: ReadonlyArray<ToolCribEntry | null>,
  { saved, unchanged, repeats, empty }: CribRules,
): Promise<ToolCrib | Refusal> => {
  const sent = entries.filter((entry) => entry !== null)
  if (unchanged === 'stands' && sameJson(sent, saved)) {
    return saved
  }
  if (sent.length !== entries.length) {
    return UNKNOWN_LIBRARY
  }
  const live = await liveEntries(workspaceId, sent, saved)
  if (!live) {
    return UNKNOWN_LIBRARY
  }
  if (empty === 'refuse' && live.length === 0) {
    return MISSING_LIBRARY
  }
  if (repeats === 'refuse' && hasRepeats(live)) {
    return UNKNOWN_LIBRARY
  }
  const kept = repeats === 'first' ? firstOfEach(live) : live
  return kept.length > MAX_CRIB_LIBRARIES
    ? TOO_MANY_LIBRARIES
    : normalizeCrib(kept.map(({ entry }) => entry))
}
