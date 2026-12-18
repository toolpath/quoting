import type { PlanToolLibrary } from './plan-tool-library'
import type { FC } from 'react'

/**
 * "9 tools used", "1 tool used", "No tools used": how many of the plan's tools came from one
 * uploaded library. Null for a copy of a plan stored before plans said it (it has no `used`).
 */
export const usedWords = ({ used }: { used?: number }): string | null =>
  used === undefined
    ? null
    : used === 0
      ? 'No tools used'
      : `${used.toLocaleString()} tool${used === 1 ? '' : 's'} used`

/** "Shop tools · v2", or its name alone where the version is not known. */
export const libraryWords = ({ name, version }: PlanToolLibrary): string =>
  version === null ? name : `${name} · v${version}`

/** Why the library as it stands is not the one planned with: deleted, or a newer version since. */
export const sinceWords = ({ deleted, newerVersion }: PlanToolLibrary): string | null =>
  deleted
    ? 'Deleted since this plan.'
    : newerVersion !== null
      ? `v${newerVersion} uploaded since this plan`
      : null

/** One library's line, and how it stands now where that differs. */
const PlanToolLibraryLine: FC<{ library: PlanToolLibrary }> = ({ library }) => {
  const used = usedWords(library)
  const since = sinceWords(library)
  return (
    <li>
      <div className="flex items-center gap-1">
        <span className="min-w-0 truncate text-gray-600 dark:text-zinc-100">
          {libraryWords(library)}
        </span>
        {used ? <span className="shrink-0 text-gray-300 dark:text-zinc-400">{used}</span> : null}
      </div>
      {since ? <p className="text-gray-300 dark:text-zinc-400">{since}</p> : null}
    </li>
  )
}

/**
 * Each uploaded tool library the plan was sent with, under the crib: how many of the plan's tools
 * came from it, and whether the library has been deleted, or had a newer version uploaded, since.
 * Nothing for a plan sent with none.
 */
export const PlanToolLibraries: FC<{ libraries: ReadonlyArray<PlanToolLibrary> }> = ({
  libraries,
}) =>
  libraries.length === 0 ? null : (
    <ul
      aria-label="Uploaded tool libraries in the plan"
      className="mt-2 flex flex-col gap-1.5 text-xs"
    >
      {libraries.map((library, index) => (
        <PlanToolLibraryLine key={index} library={library} />
      ))}
    </ul>
  )
