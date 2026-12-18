import { startTransition, useCallback, useEffect, useMemo, useState } from 'react'
import { fetchPlaybackArtifacts, fetchStockMeshBytes } from '../api'
import { engineRead, URGENT } from '../plan/read-queue'
import {
  runKey,
  isPlaybackArtifacts,
  stockCandidates,
  removalCheckpoints,
  type CalculationRun,
  type PlaybackArtifacts,
} from '../common/playback-artifacts'
import { createStockByteCache } from './stock-byte-cache'
import type { StockCheckpoints } from './removal/types'

const sourceKey = (actionId: string | null): string => actionId ?? 'initial'
/** Whether a value read back from JSON is a list of strings. */
const isStringList = (value: unknown): value is Array<string> =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
/** The selected ids, which the hook's `wanted` key lists first. */
const selectedIn = (wanted: string): Array<string> => {
  const parsed: unknown = JSON.parse(wanted)
  const ids: unknown = Array.isArray(parsed) ? parsed[0] : undefined
  return isStringList(ids) ? ids : []
}
/** The ids of a lookahead key. */
const idsIn = (key: string): Array<string> => {
  const parsed: unknown = JSON.parse(key)
  return isStringList(parsed) ? parsed : []
}
/** One array for "nothing to prefetch", so a caller omitting it does not move the hook's memos. */
const NO_PREFETCH: ReadonlyArray<string> = []
/** Exactly two independent required reads, never completed-stock fallback traversal. */
export const loadCheckpointPair = async (
  exact: ReturnType<typeof removalCheckpoints>,
  load: (actionId: string | null) => Promise<ArrayBuffer | null>,
) => {
  const [before, after] = exact
    ? await Promise.all([load(exact.before), load(exact.after)])
    : [null, null]
  return {
    before: before && after ? before : null,
    after: before && after ? after : null,
  }
}

/**
 * Where the stock's model stands: on its way (a spinner on the Stock button), or not loaded, so the
 * planned stock size is drawn in its place (a warning on the button, and a line in its tray).
 */
export type StockStatus = 'loading' | 'unavailable' | null

/** The line in the stock's tray, and over the playback bar, while it is `unavailable`. */
export const STOCK_MISSING = 'Showing the planned stock size: its model did not load'

/** The Material Removal button's disabled reason where an operation's stock models are absent. */
export const NO_REMOVAL_STOCK = 'Needs the stock models before and after this operation'

interface StockAnswer {
  scope: string
  wanted: string
  glb: ArrayBuffer | null
  key: string | null
  status: StockStatus
}

/** Hold the visible IPG during a same-run request, never across parts/runs or decode failures. */
export const pendingStock = (
  held: StockAnswer,
  scope: string,
  wanted: string,
  broken: ReadonlySet<string>,
): StockAnswer => ({
  scope,
  wanted,
  glb: held.scope === scope && held.key && !broken.has(held.key) ? held.glb : null,
  key: held.scope === scope && held.key && !broken.has(held.key) ? held.key : null,
  status: 'loading',
})

/** Initial stock, or one stock-after solid resolved from machining order (not selection history). */
export const useStockArtifacts = (
  partId: string,
  run: CalculationRun | null,
  selected: ReadonlyArray<string>,
  prefetch: ReadonlyArray<string> = NO_PREFETCH,
  removalAction: string | null = null,
) => {
  const scope = `${partId}:${runKey(run)}`
  const wanted = JSON.stringify([Array.from(new Set(selected)).sort(), removalAction])
  const upcomingKey = JSON.stringify(prefetch.slice(0, 2))
  const resources = useMemo(
    () => ({
      // Each part and run has caches of its own.
      scope,
      manifest: undefined as PlaybackArtifacts | null | undefined,
      bytes: createStockByteCache(),
      missing: new Set<string>(),
      broken: new Set<string>(),
      failed: new Map<string, string>(),
    }),
    [scope],
  )
  const [retry, setRetry] = useState(0)
  const [manifestVersion, setManifestVersion] = useState(0)
  const hasRun = run !== null
  const [prefetched, setPrefetched] = useState<Array<StockCheckpoints>>([])
  const [checkpoints, setCheckpoints] = useState<StockCheckpoints>({
    scope,
    actionId: null,
    status: 'unavailable',
    before: null,
    after: null,
    message: null,
  })
  const checkpointResult = useMemo<StockCheckpoints>(
    () =>
      checkpoints.scope === scope && checkpoints.actionId === removalAction
        ? checkpoints
        : {
            scope,
            actionId: removalAction,
            status: hasRun && removalAction ? 'loading' : 'unavailable',
            before: null,
            after: null,
            // No run to cut from is the operation's own case, not a failed preview.
            message: removalAction && !hasRun ? NO_REMOVAL_STOCK : null,
          },
    [checkpoints, scope, removalAction, hasRun],
  )
  const [held, setHeld] = useState({
    scope,
    wanted,
    glb: null as ArrayBuffer | null,
    key: null as string | null,
    status: null as StockStatus,
  })
  /*
    Each time the loads below start afresh (another part, run or selection, or a retry), what is
    held is reset first. Done while rendering, as the key changes, rather than in the effect.
  */
  const loadKey = JSON.stringify([scope, wanted, retry])
  const [resetFor, setResetFor] = useState<string | null>(null)
  if (resetFor !== loadKey) {
    setResetFor(loadKey)
    setCheckpoints((previous) =>
      hasRun &&
      removalAction &&
      previous.scope === scope &&
      previous.actionId === removalAction &&
      previous.status === 'ready' &&
      resources.broken.size === 0
        ? previous
        : {
            scope,
            actionId: removalAction,
            status: hasRun && removalAction ? 'loading' : 'unavailable',
            before: null,
            after: null,
            message: removalAction && !hasRun ? NO_REMOVAL_STOCK : null,
          },
    )
    setHeld((previous) =>
      hasRun
        ? pendingStock(previous, scope, wanted, resources.broken)
        : { scope, wanted, glb: null, key: null, status: null },
    )
  }
  const result =
    held.scope === scope && held.wanted === wanted
      ? held
      : pendingStock(held, scope, wanted, resources.broken)

  // The run as its two ids, the same object while they are: the loads below depend on nothing else of it.
  const planId = run?.planId ?? null
  const jobId = run?.jobId ?? null
  const loadRun = useMemo<CalculationRun | null>(
    () => (planId === null || jobId === null ? null : { planId, jobId }),
    [planId, jobId],
  )
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    // A function, so a check after an await reads the signal afresh.
    const aborted = (): boolean => signal.aborted
    if (!loadRun) {
      return () => controller.abort()
    }
    const selectedIds = selectedIn(wanted)
    const inflight = new Map<string, Promise<ArrayBuffer | null>>()
    const loadUncached = async (actionId: string | null): Promise<ArrayBuffer | null> => {
      const key = sourceKey(actionId)
      if (
        resources.missing.has(key) ||
        resources.broken.has(key) ||
        resources.failed.get(key) === wanted
      ) {
        return null
      }
      const cached = resources.bytes.get(key)
      if (cached) {
        return cached
      }
      try {
        const bytes = await engineRead(
          (cut) => fetchStockMeshBytes(partId, loadRun, actionId, cut),
          {
            urgent: URGENT,
            signal,
          },
        )
        if (aborted()) {
          return null
        }
        if (bytes) {
          if (!resources.bytes.put(key, bytes)) {
            resources.broken.add(key)
            return null
          }
        } else {
          resources.missing.add(key)
        }
        return bytes
      } catch (_error) {
        if (!aborted()) {
          resources.failed.set(key, wanted)
        }
        return null
      }
    }
    const load = (actionId: string | null): Promise<ArrayBuffer | null> => {
      const key = sourceKey(actionId),
        pending = inflight.get(key)
      if (pending) {
        return pending
      }
      const request = loadUncached(actionId)
      inflight.set(key, request)
      void request.finally(() => {
        if (inflight.get(key) === request) {
          inflight.delete(key)
        }
      })
      return request
    }
    const resolve = async (
      manifest: PlaybackArtifacts,
      ids: ReadonlyArray<string>,
      display: boolean,
    ) => {
      const candidates = stockCandidates(manifest, ids)
      for (const action of candidates) {
        if (aborted()) {
          return
        }
        const glb = await load(action)
        if (glb && !aborted()) {
          if (display) {
            setHeld({ scope, wanted, glb, key: sourceKey(action), status: null })
          }
          return
        }
      }
      if (display && !aborted()) {
        setHeld({
          scope,
          wanted,
          glb: null,
          key: null,
          status: resources.failed.size > 0 || resources.broken.size > 0 ? 'unavailable' : null,
        })
      }
    }
    void (async () => {
      try {
        if (resources.manifest === undefined) {
          const manifest = await engineRead((cut) => fetchPlaybackArtifacts(partId, loadRun, cut), {
            urgent: URGENT,
            signal,
          })
          if (aborted()) {
            return
          }
          if (
            manifest &&
            (!isPlaybackArtifacts(manifest) || runKey(manifest.run) !== runKey(loadRun))
          ) {
            throw new Error('Stale calculation manifest')
          }
          resources.manifest = manifest
          setManifestVersion((version) => version + 1)
        }
        const manifest = resources.manifest
        if (manifest) {
          if (removalAction && !aborted()) {
            const exact = removalCheckpoints(manifest, removalAction)
            // Required removal inputs win over ordinary fallback traversal. Only two independent
            // requests overlap, and display resolution shares these same in-flight/cache entries.
            const { before, after } = await loadCheckpointPair(exact, load)
            // Absent, as published, rather than failed to load: said on the button, not as a failure.
            const absent =
              !exact ||
              [exact.before, exact.after].some((id) => resources.missing.has(sourceKey(id)))
            if (!aborted()) {
              setCheckpoints((previous) =>
                previous.scope === scope &&
                previous.actionId === removalAction &&
                previous.status === 'ready' &&
                previous.before === before &&
                previous.after === after
                  ? previous
                  : {
                      scope,
                      actionId: removalAction,
                      status: before && after ? 'ready' : 'unavailable',
                      before: before && after ? before : null,
                      after: before && after ? after : null,
                      message: before && after ? null : absent ? NO_REMOVAL_STOCK : null,
                    },
              )
            }
          }
          await resolve(manifest, selectedIds, true)
        } else if (!aborted()) {
          setCheckpoints({
            scope,
            actionId: removalAction,
            status: 'unavailable',
            before: null,
            after: null,
            message: removalAction ? NO_REMOVAL_STOCK : null,
          })
          setHeld({ scope, wanted, glb: null, key: null, status: null })
        }
      } catch (_error) {
        if (!aborted()) {
          setCheckpoints({
            scope,
            actionId: removalAction,
            status: 'unavailable',
            before: null,
            after: null,
            // Failed to load, so the preview failed rather than being impossible.
            message: null,
          })
          setHeld({
            scope,
            wanted,
            glb: null,
            key: null,
            status: 'unavailable',
          })
        }
      }
    })()
    return () => controller.abort()
  }, [scope, wanted, resources, retry, partId, loadRun, removalAction])

  const [prunedFor, setPrunedFor] = useState(upcomingKey)
  if (prunedFor !== upcomingKey) {
    setPrunedFor(upcomingKey)
    const upcoming = idsIn(upcomingKey)
    setPrefetched((previous) =>
      previous.filter(
        (entry) =>
          entry.scope === scope && entry.actionId !== null && upcoming.includes(entry.actionId),
      ),
    )
  }

  // Lookahead has its own cancellation. Turning Autoplay off cannot restart the selected
  // action's stock or its checkpoint pair.
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const upcoming = idsIn(upcomingKey)
    const manifest = resources.manifest
    // A function, so a check after an await reads the signal afresh.
    const aborted = (): boolean => signal.aborted
    if (!loadRun || !manifest || upcoming.length === 0) {
      return () => controller.abort()
    }
    const load = async (actionId: string | null): Promise<ArrayBuffer | null> => {
      const key = sourceKey(actionId)
      const cached = resources.bytes.get(key)
      if (cached) {
        return cached
      }
      if (aborted() || resources.missing.has(key) || resources.broken.has(key)) {
        return null
      }
      try {
        const bytes = await engineRead(
          (cut) => fetchStockMeshBytes(partId, loadRun, actionId, cut),
          {
            signal,
          },
        )
        return !aborted() && bytes && resources.bytes.put(key, bytes) ? bytes : null
      } catch (_error) {
        return null
      }
    }
    void (async () => {
      for (const actionId of upcoming) {
        if (aborted()) {
          return
        }
        if (removalAction) {
          const exact = removalCheckpoints(manifest, actionId)
          const { before, after } = await loadCheckpointPair(exact, load)
          if (before && after && !aborted()) {
            startTransition(() =>
              setPrefetched((held) => [
                ...held.filter((entry) => entry.actionId !== actionId),
                { scope, actionId, status: 'ready', before, after, message: null },
              ]),
            )
          }
        } else {
          for (const candidate of stockCandidates(manifest, [actionId])) {
            if (aborted() || (await load(candidate))) {
              break
            }
          }
        }
      }
    })()
    return () => controller.abort()
  }, [scope, partId, loadRun, resources, manifestVersion, removalAction, upcomingKey])

  // Stable while nothing in them changes, so the viewer's props built from them are too.
  const upcomingCheckpoints = useMemo(
    () =>
      removalAction
        ? prefetch.flatMap((id) =>
            prefetched.filter((entry) => entry.scope === scope && entry.actionId === id),
          )
        : [],
    [removalAction, prefetch, prefetched, scope],
  )
  const onDecodeError = useCallback(() => {
    if (result.key && held.scope === scope && held.wanted === wanted) {
      resources.bytes.delete(result.key)
      resources.broken.add(result.key)
      setRetry((count) => count + 1)
    }
  }, [result.key, held.scope, held.wanted, scope, wanted, resources, setRetry])

  return {
    scope,
    glb: result.glb,
    key: result.key ? `${scope}:${result.key}` : scope,
    /** Whether the stock model is loading or did not load (`StockStatus`); null once drawn. */
    status: run ? result.status : null,
    checkpoints: checkpointResult,
    upcomingCheckpoints,
    onDecodeError,
  }
}
