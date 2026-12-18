import type { Hono } from 'hono'
import { baselineRun, runKey, type CalculationRun } from '../../src/common/playback-artifacts'
import { PartEstimate } from '../data/entities/part-estimate'
import { findWorkspacePart } from '../lib/workspace-records'
import {
  ArtifactError,
  fetchStockMesh,
  fetchToolpathGeometry,
  readEngineArtifacts,
} from '../lib/engine-artifacts'
import {
  readPlaybackManifest,
  storePlaybackManifest,
  readStockMesh,
  storeStockMesh,
  readFixtureMesh,
  storeFixtureMesh,
} from '../lib/playback-artifacts'
import { readActionToolpath, storeActionToolpath } from '../lib/part-toolpaths'
import { toArrayBuffer } from '../lib/part-artifacts'
import { isObject } from '../../src/common/is-record'
import { isContentfulStatus } from '../lib/http-status'
import { bodyId, workspaceGuard, pathId } from './http'
import { log } from '../log'

/** Whether the baseline's setups, as Toolpath sent them, hold an action with this id. */
const baselineHasAction = (setups: unknown, actionId: string | null): boolean =>
  Array.isArray(setups) &&
  setups.some(
    (setup: unknown) =>
      isObject(setup) &&
      Array.isArray(setup.actions) &&
      setup.actions.some((action: unknown) => isObject(action) && action.actionId === actionId),
  )

/** Whether the stored baseline has a setup of this `idx`. */
const baselineHasSetup = (setups: unknown, setupIdx: number): boolean =>
  Array.isArray(setups) &&
  setups.some((setup: unknown) => isObject(setup) && setup.idx === setupIdx)

/** Authenticated read-through copies. Every response names the baseline's accepted calculation. */
export const registerPlaybackArtifacts = (app: Hono): void => {
  for (const kind of ['playback-artifacts', 'stock-mesh', 'fixture-mesh', 'toolpath'] as const) {
    app.get(
      `/api/parts/:id/${kind}`,
      workspaceGuard(async ({ workspace, apiKey }, c) => {
        c.header('Cache-Control', 'private, no-store')
        const part = await findWorkspacePart(workspace.id, pathId(c))
        if (!part) {
          return c.json({ error: 'not_found', message: 'No such part.' }, 404)
        }
        const planId = bodyId(c.req.query('plan'))
        const jobId = bodyId(c.req.query('run'))
        const requested: CalculationRun | null = planId && jobId ? { planId, jobId } : null
        const estimate = await PartEstimate.findOneBy({ partId: part.id })
        const accepted = baselineRun(estimate?.baseline ?? null)
        // Revision copies keep the accepted baseline and its durable artifact origin.
        const artifactPartId = bodyId(estimate?.baseline?.artifactPartId) ?? part.id
        if (!requested || !accepted || runKey(requested) !== runKey(accepted)) {
          return c.json(
            {
              error: 'stale_calculation',
              message: 'The calculation has changed. Reload the part.',
            },
            409,
          )
        }
        const actionId = c.req.query('action') ?? null
        const known = baselineHasAction(estimate?.baseline?.setups, actionId)
        if ((kind === 'toolpath' && !actionId) || (actionId !== null && !known)) {
          return c.json({ error: 'no_artifact', message: 'No geometry for this action.' }, 404)
        }
        // What holds the part is a setup's: one of the displayed baseline's, by its idx.
        const setupQuery = c.req.query('setup')
        const setupIdx = setupQuery && /^\d+$/.test(setupQuery) ? Number(setupQuery) : null
        if (
          kind === 'fixture-mesh' &&
          (setupIdx === null || !baselineHasSetup(estimate?.baseline?.setups, setupIdx))
        ) {
          return c.json({ error: 'no_artifact', message: 'No geometry for this setup.' }, 404)
        }
        // A slow Engine/object-store answer must not land on a since-recalculated part.
        const stillCurrent = async () => {
          const now = await findWorkspacePart(workspace.id, part.id)
          const current = await PartEstimate.findOneBy({ partId: part.id })
          return now && runKey(baselineRun(current?.baseline ?? null)) === runKey(requested)
        }
        const keep = async <T>(write: Promise<T>): Promise<T | undefined> =>
          write.catch(() => {
            log.warn('Storing a playback artifact failed', { kind, partId: part.id })
            return undefined
          })
        try {
          let manifest =
            kind === 'playback-artifacts'
              ? await readPlaybackManifest(workspace.id, artifactPartId, requested)
              : null
          let bytes =
            kind === 'stock-mesh'
              ? await readStockMesh(workspace.id, artifactPartId, requested, actionId)
              : kind === 'fixture-mesh' && setupIdx !== null
                ? await readFixtureMesh(workspace.id, artifactPartId, requested, setupIdx)
                : null
          let path =
            kind === 'toolpath' && actionId
              ? await readActionToolpath(workspace.id, artifactPartId, actionId, requested)
              : null
          if (!manifest && !bytes && !path) {
            const live = await readEngineArtifacts(workspace.id, apiKey, requested)
            if (live) {
              const kept = await keep(
                storePlaybackManifest(workspace.id, artifactPartId, live.manifest),
              )
              if (kind === 'playback-artifacts') {
                manifest = kept ?? live.manifest
              } else if (kind === 'stock-mesh') {
                const url =
                  actionId === null
                    ? live.initialStockUrl
                    : live.actions.get(actionId)?.stockAfterUrl
                bytes = url ? await fetchStockMesh(url) : null
                if (bytes) {
                  await keep(
                    storeStockMesh(workspace.id, artifactPartId, requested, actionId, bytes),
                  )
                }
              } else if (kind === 'fixture-mesh' && setupIdx !== null) {
                const url = live.fixtureUrls.get(setupIdx)
                bytes = url ? await fetchStockMesh(url) : null
                if (bytes) {
                  await keep(
                    storeFixtureMesh(workspace.id, artifactPartId, requested, setupIdx, bytes),
                  )
                }
              } else if (actionId) {
                const url = live.actions.get(actionId)?.toolpathUrl
                path = url ? await fetchToolpathGeometry(url) : null
                if (path) {
                  await keep(
                    storeActionToolpath(workspace.id, artifactPartId, actionId, path, requested),
                  )
                }
              }
            }
          }
          if (!(await stillCurrent())) {
            return c.json(
              {
                error: 'stale_calculation',
                message: 'The calculation has changed. Reload the part.',
              },
              409,
            )
          }
          if (manifest) {
            return c.json(manifest)
          }
          if (bytes) {
            c.header('Content-Type', 'model/gltf-binary')
            // These bytes are HTTP-decompressed. Never copy Engine's gzip header onto them.
            return c.body(toArrayBuffer(bytes))
          }
          if (path) {
            return c.json(path)
          }
          return c.json(
            {
              error: 'no_artifact',
              message: 'This calculation has no geometry for that selection.',
            },
            404,
          )
        } catch (error) {
          return c.json(
            {
              error: 'artifact_unavailable',
              message:
                error instanceof ArtifactError
                  ? error.message
                  : 'Could not read calculation geometry.',
            },
            error instanceof ArtifactError && isContentfulStatus(error.status) ? error.status : 502,
          )
        }
      }),
    )
  }
}
