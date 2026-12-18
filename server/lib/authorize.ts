import type { Context } from 'hono'
import { authenticate, resolveWorkspace } from '../auth'
import type { SessionLookup } from '../auth/session-store'
import type { Workspace } from '../data/entities/workspace'
import { ForeignKey, KeyRejected, VerificationUnavailable } from './verify-key'

/**
 * Which workspace a data request belongs to, or null when it belongs to none.
 *
 * The deployment's authenticator says who sent the request and its resolver finds the workspace
 * (`server/auth`). A Toolpath key is checked with Toolpath on every request, so a key revoked in the
 * portal stops working on its next request. A page's requests made together share one check;
 * nothing is cached past it.
 *
 * Null for a request that says nothing about who sent it. A key Toolpath rejects throws
 * {@link KeyRejected}, with its status (401); where Toolpath cannot say, this throws
 * {@link VerificationUnavailable} (503) — never a local lookup of the key.
 *
 * With `TOOLPATH_API_KEY` set the configured key is used: nothing a request sends can name a
 * different organization in a deployment that serves exactly one. A key of another organization
 * throws {@link ForeignKey} (403).
 */
export interface RequestWorkspace {
  workspace: Workspace
  /**
   * The Toolpath credential this request calls Toolpath with — uploading a part needs it. Never
   * sent to the browser and never stored.
   */
  apiKey: string
}

export const workspaceForRequest = async (
  c: Context,
  lookup?: SessionLookup,
): Promise<RequestWorkspace | null> => {
  const principal = await authenticate(c, lookup)
  if (!principal) {
    return null
  }
  const resolved = await resolveWorkspace(principal)
  if ('workspace' in resolved) {
    return resolved
  }
  if (resolved.kind === 'signed-out') {
    return null
  }
  if (resolved.kind === 'unavailable') {
    throw new VerificationUnavailable()
  }
  if (resolved.kind === 'forbidden') {
    throw new ForeignKey()
  }
  throw new KeyRejected(resolved.status)
}
