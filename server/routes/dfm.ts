import type { Context, Hono } from 'hono'
import { getFeatureDatasheet } from '../lib/engine'
import { getPartEstimate } from '../lib/part-estimates'
import { findWorkspacePart } from '../lib/workspace-records'
import { DatasheetsUnread, featureGeometry, measuredDatasheet, recheckDfm } from '../lib/part-dfm'
import { body, workspaceGuard, partFailure, pathId, toolpathRefusal } from './http'

/** Longer than any tag Toolpath gives a feature: refused before anything is looked up. */
const MAX_TAG_LENGTH = 64

const notAnalyzed = (c: Context) =>
  c.json({ error: 'not_analyzed', message: 'Toolpath has no analysis of this part to read.' }, 404)

const sheetsUnavailable = {
  error: 'sheets_unavailable',
  message: 'Could not read the feature’s datasheet.',
}

/**
 * A part's DFM flags, checked again against the shop's rules now; and its features as Toolpath read
 * them, for the plan page's feature details.
 */
export const registerDfm = (app: Hono): void => {
  /**
   * Every feature's sheet — the figures read from its datasheet — by lower-cased tag: the part's
   * kept copy, or Toolpath's, kept for next time. 404 `not_analyzed` until Toolpath has a report.
   */
  app.get(
    '/api/parts/:id/feature-sheets',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const part = await findWorkspacePart(workspace.id, pathId(c))
      if (!part) {
        return partFailure(c, 'not_found')
      }
      try {
        const geometry = await featureGeometry(workspace.id, apiKey, part)
        return geometry ? c.json({ sheets: geometry.sheets }) : notAnalyzed(c)
      } catch (error) {
        return toolpathRefusal(c, error, sheetsUnavailable)
      }
    }),
  )

  /**
   * One feature's datasheet as the API sent it (null where there is none), for its details' reach,
   * fields and raw record. The tag is looked up in the part's kept features, its tilt directions'
   * among them, and Toolpath asked by the id kept for it; else it is one the report does not list —
   * a plan's stated or trimmed feature — read as the DFM check reads it (`measuredDatasheet`): the
   * datasheet kept for that tag, else what Toolpath measured of it. None measured (a plan made
   * before Toolpath measured them, a feature it refused) is no datasheet.
   */
  app.get(
    '/api/parts/:id/features/:tag/datasheet',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const tag = c.req.param('tag') ?? ''
      if (tag.length === 0 || tag.length > MAX_TAG_LENGTH) {
        return c.json({ error: 'invalid_tag', message: 'No such feature.' }, 400)
      }
      const part = await findWorkspacePart(workspace.id, pathId(c))
      if (!part) {
        return partFailure(c, 'not_found')
      }
      try {
        const geometry = await featureGeometry(workspace.id, apiKey, part)
        if (!geometry || !part.enginePartId) {
          return notAnalyzed(c)
        }
        const wanted = tag.toLowerCase()
        const feature = [...geometry.features, ...(geometry.tiltFeatures ?? [])].find(
          (each) => each.tag.toLowerCase() === wanted,
        )
        if (!feature?.featureId) {
          return c.json({
            datasheet: await measuredDatasheet(workspace.id, apiKey, part, geometry, wanted),
          })
        }
        const read = await getFeatureDatasheet(apiKey, part.enginePartId, feature.featureId)
        return read ? c.json(read) : notAnalyzed(c)
      } catch (error) {
        return toolpathRefusal(
          c,
          error instanceof DatasheetsUnread ? error.reason : error,
          sheetsUnavailable,
        )
      }
    }),
  )

  /**
   * Check the part again and store what is found, with the time its rules add: after its rules
   * change, or when its datasheets could not be read before. Only Toolpath's free reads are made;
   * nothing is planned. Answers the part's estimate as it now stands. A changed price takes the
   * part's approval with it, and on a sent quote needs `{ unsend: true }` (409 `would_unsend`).
   */
  app.post(
    '/api/parts/:id/dfm/recheck',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const unsend = (await body(c)).unsend === true
      let result: Awaited<ReturnType<typeof recheckDfm>>
      try {
        result = await recheckDfm(workspace.id, apiKey, pathId(c), unsend)
      } catch (error) {
        // The part keeps its flags, still stale: 429 where Toolpath asked to wait, else 502.
        if (error instanceof DatasheetsUnread) {
          return toolpathRefusal(c, error.reason, {
            error: 'sheets_unavailable',
            message: 'Could not read the part’s datasheets, so its flags are as they were.',
          })
        }
        throw error
      }
      switch (result) {
        case 'not_found':
        case 'locked':
          return partFailure(c, result)
        case 'no_times':
          return c.json(
            { error: 'no_times', message: 'This part has no machining times to check yet.' },
            409,
          )
        case 'moved':
          return c.json(
            { error: 'moved', message: 'New machining times arrived while it was checked.' },
            409,
          )
        case 'would_unsend':
          return c.json(
            {
              error: 'would_unsend',
              message: 'Rechecking changes what this sent quote offers, so it would be unsent.',
            },
            409,
          )
        case true:
          break
      }
      const estimate = await getPartEstimate(workspace.id, pathId(c), apiKey)
      return typeof estimate === 'string' ? partFailure(c, estimate) : c.json(estimate)
    }),
  )
}
