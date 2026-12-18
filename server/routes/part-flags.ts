import type { Hono } from 'hono'
import { listRevisionFlags, setPartFlag } from '../lib/part-flags'
import { body, workspaceGuard, pathId, text } from './http'

/**
 * A part's flag and its note — something to come back to before the quote goes out.
 *
 * Routes of their own, beside the quote's, so flags are added to what a quote's page reads rather
 * than changing how every part is summarized.
 */
export const registerPartFlags = (app: Hono): void => {
  /** Every flag on one revision's parts. */
  app.get(
    '/api/quotes/:id/flags',
    workspaceGuard(async ({ workspace }, c) => {
      const revisionId = text(c.req.query('revisionId'))
      if (!revisionId) {
        return c.json({ error: 'missing_revision', message: 'Say which revision.' }, 400)
      }
      const flags = await listRevisionFlags(workspace.id, pathId(c), revisionId)
      return flags
        ? c.json({ flags })
        : c.json({ error: 'not_found', message: 'No such quote.' }, 404)
    }),
  )

  /** Flag a part, or change its note. `{ note }`, which may be empty. */
  app.put(
    '/api/parts/:id/flag',
    workspaceGuard(async ({ workspace }, c) => {
      const note = (await body(c)).note
      const saved = await setPartFlag(
        workspace.id,
        pathId(c),
        typeof note === 'string' ? note.trim() : '',
      )
      if (saved === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      if (saved === 'locked') {
        return c.json({ error: 'locked', message: 'This revision is locked.' }, 409)
      }
      return c.json({ flag: saved })
    }),
  )

  /** Clear a part's flag. */
  app.delete(
    '/api/parts/:id/flag',
    workspaceGuard(async ({ workspace }, c) => {
      const saved = await setPartFlag(workspace.id, pathId(c), null)
      if (saved === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      if (saved === 'locked') {
        return c.json({ error: 'locked', message: 'This revision is locked.' }, 409)
      }
      return c.json({ flag: null })
    }),
  )
}
