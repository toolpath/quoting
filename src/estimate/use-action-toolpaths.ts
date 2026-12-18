import { startTransition, useCallback, useEffect, useMemo, useState } from 'react'
import { fetchActionToolpath, type ActionToolpath } from '../api'
import { runKey, type CalculationRun } from '../common/playback-artifacts'

export interface ActionToolpaths {
  /** The selected actions' paths that have arrived, in selection order — what the overlay draws. */
  toolpaths: ReadonlyArray<ActionToolpath>
  /** One action's path: undefined until it has been fetched, null when it has none. */
  toolpathOf: (actionId: string) => ActionToolpath | null | undefined
  /**
   * Whether asking for one action's path failed — the server erred, Toolpath was asked too often,
   * the network dropped — rather than the path not having arrived yet. The path stays undefined
   * meanwhile, since nothing has said there is none.
   */
  failedOf: (actionId: string) => boolean
}

/**
 * The paths fetched for one part, by action id — null for an action with none — and the actions
 * whose last fetch failed, each with what was wanted when it did (see {@link wantedKey}).
 */
export interface ToolpathCache {
  paths: ReadonlyMap<string, ActionToolpath | null>
  failed: ReadonlyMap<string, string>
}

export const EMPTY_CACHE: ToolpathCache = { paths: new Map(), failed: new Map() }

/** How many paths are asked for at once: a whole setup's are fetched a few at a time. */
const FETCHES_AT_ONCE = 4

/**
 * Everything wanted at once — selected actions and bounded lookahead — as one value.
 *
 * What a failure is held against. It stands while this stays the same. Once it changes, the hook
 * asks again for anything wanted that failed, and the action is waiting again rather than failed
 * from that very render — before the effect that asks has run — so nothing downstream acts on a
 * failure that is already being retried.
 */
export const wantedKey = (
  actionIds: ReadonlyArray<string>,
  prefetch: ReadonlyArray<string>,
): string => JSON.stringify([actionIds, prefetch])

const isStringArray = (value: unknown): value is Array<string> =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/** A {@link wantedKey} read back: the selection's ids, and those fetched ahead of it. */
const wantedIds = (wanted: string): { selected: Array<string>; prefetch: Array<string> } => {
  const parsed: unknown = wanted === '' ? [] : JSON.parse(wanted)
  const entries: ReadonlyArray<unknown> = Array.isArray(parsed) ? parsed : []
  const [selected, prefetch] = entries
  return {
    selected: isStringArray(selected) ? selected : [],
    prefetch: isStringArray(prefetch) ? prefetch : [],
  }
}

/** An answer: the path, or null for an action with none. Any failure before it is over. */
export const withAnswer = (
  cache: ToolpathCache,
  actionId: string,
  path: ActionToolpath | null,
): ToolpathCache => ({
  ...withoutFailure(cache, actionId),
  paths: new Map(cache.paths).set(actionId, path),
})

/**
 * A fetch that failed, held against what was wanted when it did. Not an answer: nothing goes in
 * `paths`, so the action's path stays unknown rather than becoming "none".
 */
export const withFailure = (
  cache: ToolpathCache,
  actionId: string,
  wanted: string,
): ToolpathCache => ({ ...cache, failed: new Map(cache.failed).set(actionId, wanted) })

/** A failure forgotten, as it is once the action is asked for again. The same cache without one. */
export const withoutFailure = (cache: ToolpathCache, actionId: string): ToolpathCache => {
  if (!cache.failed.has(actionId)) {
    return cache
  }
  const failed = new Map(cache.failed)
  failed.delete(actionId)
  return { ...cache, failed }
}

/** Whether an action's fetch failed, with nothing wanted changed since. */
export const hasFailed = (cache: ToolpathCache, actionId: string, wanted: string): boolean =>
  cache.failed.get(actionId) === wanted

/**
 * The toolpaths for the currently selected actions, fetched as the selection changes.
 *
 * One request per selected action, to draw its cut path over the part. Answers are cached by action
 * id for the life of the part, so re-selecting one already seen costs nothing and toggling between a
 * few actions does not refetch; opening a different part starts the cache clean. The paths handed
 * back are always the selection's own: a slow answer for a since-deselected action lands in the
 * cache, ready if the action is picked again, and never on the model in the new one's place.
 *
 * `prefetch` asks for the next two actions in machining order, before they are selected.
 *
 * An action with no path (refused, empty, or a part whose toolpaths have expired) is answered 404,
 * resolves to null, and simply contributes no overlay.
 *
 * Any other failure is not an answer, and is not cached as one: playback reads null as "nothing to
 * play" and passes over it, which a moment's server error must not make it do for the life of the
 * page. The action is left unasked instead, so the next time the selection or the prefetch changes
 * and still wants it, it is asked for again; until then `failedOf` says it failed, so the page can
 * say so rather than wait on it forever.
 */
export const useActionToolpaths = (
  partId: string,
  actionIds: ReadonlyArray<string>,
  prefetch: ReadonlyArray<string> = [],
  run: CalculationRun | null = null,
): ActionToolpaths => {
  const scope = `${partId}:${runKey(run)}`
  const [held, setHeld] = useState(() => ({ partId: scope, cache: EMPTY_CACHE }))
  // A new part is a new cache: its action ids are its own, and its geometry lives at its own urls.
  const cache = held.partId === scope ? held.cache : EMPTY_CACHE
  const requests = useMemo(
    () => ({
      scope,
      pending: new Map<string, AbortController>(),
      cache: EMPTY_CACHE,
      selected: new Array<string>(),
      desired: new Array<string>(),
      wanted: '',
    }),
    [scope],
  )
  const key = actionIds.join(',')
  const wanted = wantedKey(actionIds, prefetch)
  useEffect(
    () => () => {
      for (const request of requests.pending.values()) {
        request.abort()
      }
      requests.pending.clear()
      requests.desired = []
    },
    [requests],
  )

  const planId = run?.planId
  const jobId = run?.jobId
  useEffect(() => {
    const pinned = planId !== undefined && jobId !== undefined ? { planId, jobId } : null
    const { selected, prefetch: following } = wantedIds(wanted)
    requests.selected = selected
    requests.desired = [...new Set([...selected, ...following])]
    requests.wanted = wanted
    for (const [id, request] of requests.pending) {
      if (!requests.desired.includes(id)) {
        request.abort()
        requests.pending.delete(id)
      }
    }
    const publish = (next: ToolpathCache, id: string) => {
      requests.cache = next
      const apply = () => setHeld({ partId: requests.scope, cache: next })
      if (requests.selected.includes(id)) {
        apply()
      } else {
        startTransition(apply)
      }
    }
    const drain = () => {
      for (const id of requests.desired) {
        if (requests.pending.size >= FETCHES_AT_ONCE) {
          break
        }
        if (
          requests.pending.has(id) ||
          requests.cache.paths.has(id) ||
          hasFailed(requests.cache, id, requests.wanted)
        ) {
          continue
        }
        const controller = new AbortController()
        requests.pending.set(id, controller)
        void fetchActionToolpath(partId, id, pinned, controller.signal)
          .then(
            (path) => {
              if (!controller.signal.aborted) {
                publish(withAnswer(requests.cache, id, path), id)
              }
            },
            () => {
              if (!controller.signal.aborted) {
                publish(withFailure(requests.cache, id, requests.wanted), id)
              }
            },
          )
          .finally(() => {
            if (requests.pending.get(id) === controller) {
              requests.pending.delete(id)
              drain()
            }
          })
      }
    }
    drain()
  }, [partId, wanted, requests, planId, jobId])

  const { paths } = cache
  const toolpaths = useMemo(
    () =>
      (key === '' ? [] : key.split(','))
        .map((id) => paths.get(id))
        .filter((path): path is ActionToolpath => path !== null && path !== undefined),
    [paths, key],
  )
  const toolpathOf = useCallback((actionId: string) => paths.get(actionId), [paths])
  const failedOf = useCallback(
    (actionId: string) => hasFailed(cache, actionId, wanted),
    [cache, wanted],
  )

  return { toolpaths, toolpathOf, failedOf }
}
