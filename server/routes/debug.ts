import type { Hono } from 'hono'
import { partDebug } from '../lib/part-debug'
import { findWorkspacePart } from '../lib/workspace-records'
import { workspaceGuard, pathId } from './http'

/**
 * The Plan page's debug panel (`?debug=true`): where a part stands and the stamps that decide it —
 * fingerprints, run, baseline, draft, jobs — which the summaries carry only as states.
 * Workspace-scoped as every part route is; reads only.
 */
export const registerDebug = (app: Hono): void => {
  app.get(
    '/api/parts/:id/debug',
    workspaceGuard(async ({ workspace }, c) => {
      const part = await findWorkspacePart(workspace.id, pathId(c))
      if (!part) {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      return c.json(await partDebug(part))
    }),
  )
}
