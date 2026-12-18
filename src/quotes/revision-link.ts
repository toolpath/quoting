import { useSearchParams } from 'react-router'

/**
 * Which revision the URL is showing, or null for the open one.
 *
 * Parsed in one place because two components read it and both have to agree about what counts:
 * anything that is not a whole number of at least one is not a revision, and is treated as if it
 * were absent rather than as an error — a stale or hand-edited link opens the quote.
 */
export const useRevisionParam = (): number | null => {
  const [searchParams] = useSearchParams()
  const value = Number(searchParams.get('revision'))
  return Number.isInteger(value) && value >= 1 ? value : null
}

/**
 * A path inside a quote, carrying the revision being read.
 *
 * Every link within a quote goes through this. Without it, opening a part from a superseded
 * revision would land on the open one — the same part id, a different version of the quote — and
 * a person walking through what they sent would silently be shown what they are working on now.
 *
 * Nothing is appended for the open revision: absent means open, so a link to it is the plain
 * path, and the URL only grows a parameter once there is something to say. A path with a query
 * already (a part's, `?part=`) gains it beside that.
 */
export const withRevision = (path: string, revision: number | null): string =>
  revision === null ? path : `${path}${path.includes('?') ? '&' : '?'}revision=${revision}`
