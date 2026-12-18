import type { Loadable } from '@toolpath/ui'
import type { FeatureSheets } from '@toolpath/dfm/model'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ApiError, fetchFeatureDatasheet, fetchFeatureSheets } from '../api'
import { engineRead, type Queued, UNQUEUED, URGENT } from './read-queue'
import { isCustomKey } from './region-view'

/** A failed read as the feature details show it: the server's words, a Retry, and when to allow it. */
const failed = (error: unknown, fallback: string, retry: () => void): Loadable<never> => {
  const retryAfter = error instanceof ApiError ? error.body?.retryAfter : undefined
  return {
    status: 'error',
    message: error instanceof Error ? error.message : fallback,
    retry,
    ...(typeof retryAfter === 'number' ? { retryAt: Date.now() + retryAfter * 1000 } : {}),
  }
}

/**
 * Every feature's sheet, read when the page opens: hole labels and the details need them. Read
 * once the part's analysis is in (`analysed`): before, Toolpath has none to give. Read again as its
 * report moves on (`reportKey`, `reportKeyOf`) — a directions analysis ends, which brings more
 * features, or the part is analyzed again: the sheets in hand stay through that read, and if it
 * fails, so what is worked out from them doesn't come and go.
 */
export const useFeatureSheets = (
  partId: string,
  analysed: boolean,
  reportKey: string,
  /** How the read is made: in its turn, where the reads are queued (`read-queue.ts`). */
  queued: Queued = UNQUEUED,
): Loadable<FeatureSheets> => {
  const [sheets, setSheets] = useState<Loadable<FeatureSheets>>({ status: 'loading' })
  const queue = useRef(queued)
  useLayoutEffect(() => {
    queue.current = queued
  })
  const [attempt, setAttempt] = useState(0)
  /** The part the sheets in hand are of: another part's are never kept. */
  const readFor = useRef(partId)
  useEffect(() => {
    if (!analysed) {
      return
    }
    let cancelled = false
    const keep = readFor.current === partId
    const kept = (was: Loadable<FeatureSheets>) => keep && was.status === 'ready'
    // Loading already, as it starts: the same value, so the page isn't drawn again for nothing.
    setSheets((was) => (kept(was) || was.status === 'loading' ? was : { status: 'loading' }))
    queue
      .current((signal) => fetchFeatureSheets(partId, signal))
      .then(({ sheets: value }) => {
        if (!cancelled) {
          readFor.current = partId
          setSheets({ status: 'ready', value })
        }
      })
      .catch(
        (error: unknown) =>
          !cancelled &&
          setSheets((was) =>
            kept(was)
              ? was
              : failed(error, 'Could not read the part’s feature datasheets.', () =>
                  setAttempt((count) => count + 1),
                ),
          ),
      )
    return () => {
      cancelled = true
    }
  }, [partId, analysed, reportKey, attempt])
  return sheets
}

/** Not read yet: one value, so what is worked out from it holds until the read comes back. */
const LOADING: Loadable<never> = { status: 'loading' }

/** None to read: a folder's own feature isn't the report's, so Toolpath has no datasheet for it. */
const NONE: Loadable<unknown> = { status: 'ready', value: null }

/** How long a chosen feature must stay chosen before its datasheet is read. */
const SETTLE_MS = 250

/**
 * The chosen feature's datasheet, read when it is chosen and kept for the visit, for the plan shown
 * (`run`, its plan and job): once the part is planned again, each feature is read again, as a
 * feature of the plan before with none may have one now.
 */
export const useFeatureDatasheet = (
  partId: string,
  tag: string | null,
  run = '',
): Loadable<unknown> => {
  const [read, setRead] = useState<ReadonlyMap<string, Loadable<unknown>>>(new Map())
  const load = useCallback(
    (key: string, tagKey: string) => {
      const settle = (value: Loadable<unknown>) => setRead((was) => new Map(was).set(key, value))
      settle({ status: 'loading' })
      engineRead((signal) => fetchFeatureDatasheet(partId, tagKey, { signal }), { urgent: URGENT })
        .then(({ datasheet }) => settle({ status: 'ready', value: datasheet }))
        .catch((error: unknown) =>
          settle(
            failed(error, 'Could not read this feature’s datasheet.', () => load(key, tagKey)),
          ),
        )
    },
    [partId],
  )
  const own = tag !== null && isCustomKey(tag)
  const tagKey = own ? null : (tag?.toLowerCase() ?? null)
  const key = tagKey === null ? null : `${run}\n${tagKey}`
  // Another read finishing doesn't restart the wait: only whether this one is known does.
  const known = key !== null && read.has(key)
  // Read once the choice settles: arrowing through the rows reads only the one stopped on.
  useEffect(() => {
    if (key === null || tagKey === null || known) {
      return
    }
    const timer = setTimeout(() => load(key, tagKey), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [key, tagKey, known, load])
  return own ? NONE : ((key !== null ? read.get(key) : undefined) ?? LOADING)
}
