import type { Hono } from 'hono'
import { verifyArtifactToken } from '../lib/artifact-urls'
import { toArrayBuffer } from '../lib/part-artifacts'
import { getObjectStore } from '../lib/storage'

/** A year — a stored artifact's bytes never change, so a browser may keep them as long as it likes. */
const ARTIFACT_TTL_SECONDS = 60 * 60 * 24 * 365

/**
 * Serving a stored artifact by signed token — the filesystem store's stand-in for a presigned URL.
 *
 * Unlike every other route, this one is not workspace-scoped and carries no `Authorization`: the
 * viewer fetching a mesh sends neither, so the signed token *is* the credential. It names one
 * object and expires, and cannot be forged (see {@link verifyArtifactToken}), so possession of a
 * valid one is the grant. Only the filesystem store hands these out; an S3 deployment presigns and
 * never routes a mesh through here.
 */
export const registerArtifacts = (app: Hono): void => {
  app.get('/api/artifacts/:token', async (c) => {
    const artifact = verifyArtifactToken(c.req.param('token'))
    if (!artifact) {
      return c.json({ error: 'invalid_token', message: 'This link is not valid.' }, 403)
    }
    const bytes = await getObjectStore().get(artifact.key)
    if (!bytes) {
      return c.json({ error: 'not_found', message: 'No such artifact.' }, 404)
    }
    return c.body(toArrayBuffer(bytes), 200, {
      'content-type': artifact.contentType,
      'cache-control': `private, max-age=${ARTIFACT_TTL_SECONDS}, immutable`,
    })
  })
}
