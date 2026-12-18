import { useEffect, useMemo, useReducer } from 'react'
import { fetchFixtureMeshBytes, fetchPlaybackArtifacts } from '../api'
import { engineRead, URGENT } from '../plan/read-queue'
import {
  isPlaybackArtifacts,
  runKey,
  type CalculationRun,
  type PlaybackArtifacts,
} from '../common/playback-artifacts'
import { createStockByteCache } from './stock-byte-cache'

/** The raw models held of a run: those it lists, or the few last opened, whichever is more. */
const HELD = 4

/**
 * What holds the part in a setup of the run (by Toolpath's `idx`): its model, where the run's
 * manifest lists one, read and held as the run's stock is (`useStockArtifacts`). Null for no setup,
 * none listed — thin air, a plan from before Toolpath said — or while it is read or failed to be;
 * a setup opened again asks again. `prefetch` reads every setup the run lists up front, so moving
 * between them never waits; without it, a setup is read as it is opened.
 */
export const useFixtureModel = (
  partId: string,
  run: CalculationRun | null,
  setupIdx: number | null,
  { prefetch = false }: { prefetch?: boolean } = {},
): ArrayBuffer | null => {
  const scope = `${partId}:${runKey(run)}`
  // Everything read of this part's run, dropped with it: a late answer lands on a scope gone.
  const resources = useMemo(
    () => ({
      manifest: undefined as PlaybackArtifacts | null | undefined,
      bytes: createStockByteCache(),
      missing: new Set<number>(),
    }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- made afresh for each part's run: `scope` is what it is kept for, read by nothing inside
    [scope],
  )
  const [, landed] = useReducer((count: number) => count + 1, 0)
  /** What to read: every setup listed, or the one open. */
  const wanted = prefetch ? 'listed' : setupIdx
  useEffect(() => {
    if (!run || wanted === null) {
      return
    }
    const controller = new AbortController()
    const signal = controller.signal
    const read = async (idx: number) => {
      if (resources.bytes.get(String(idx)) || resources.missing.has(idx)) {
        return
      }
      const glb = await engineRead((cut) => fetchFixtureMeshBytes(partId, run, idx, cut), {
        urgent: URGENT,
        signal,
      })
      if (signal.aborted) {
        return
      }
      if (!glb) {
        resources.missing.add(idx)
        return
      }
      resources.bytes.put(String(idx), glb)
      landed()
    }
    void (async () => {
      try {
        if (resources.manifest === undefined) {
          const manifest = await engineRead((cut) => fetchPlaybackArtifacts(partId, run, cut), {
            urgent: URGENT,
            signal,
          })
          if (signal.aborted) {
            return
          }
          resources.manifest =
            manifest && isPlaybackArtifacts(manifest) && runKey(manifest.run) === runKey(run)
              ? manifest
              : null
          // Room for every setup listed, so none read up front is dropped before it is shown.
          resources.bytes = createStockByteCache(
            undefined,
            Math.max(HELD, resources.manifest?.fixtures?.length ?? 0),
          )
        }
        const listed = resources.manifest?.fixtures ?? []
        await Promise.all(
          (wanted === 'listed' ? listed : listed.filter((idx) => idx === wanted)).map(read),
        )
      } catch (_error) {
        // Not read: no vise is drawn, and the setup opened again asks again.
      }
    })()
    return () => controller.abort()
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `run` by its identity (`scope`): a run read again as the same is the same run
  }, [scope, resources, wanted, partId, run?.planId, run?.jobId])
  return run && setupIdx !== null ? (resources.bytes.get(String(setupIdx)) ?? null) : null
}
