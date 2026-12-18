import type { RequestWorkspace } from '../lib/authorize'
import { resolveOnlyWorkspaceKey } from '../lib/only-workspace'
import type { KeyWorkspace } from '../lib/workspaces'
import type { Refusal, WorkspaceResolver } from './types'

type ResolvedKey = Extract<KeyWorkspace, { outcome: 'resolved' }>

/**
 * What a key opened, as a request reads it: its workspace, to call Toolpath with `apiKey`, or why
 * not.
 */
export const requestWorkspaceOf = (
  resolved: KeyWorkspace,
  apiKey: string,
): RequestWorkspace | Refusal => {
  if (resolved.outcome === 'unavailable') {
    return { kind: 'unavailable' }
  }
  if (resolved.outcome === 'rejected') {
    return { kind: 'rejected', status: resolved.status }
  }
  return { workspace: resolved.workspace, apiKey }
}

/**
 * Whether a request's own key is of the configured key's Toolpath organization: checked with
 * Toolpath, like any key. The app's one workspace opens for whichever key works, so it is the two
 * keys' organizations that are compared; a key Toolpath does not name the organization of opens
 * nothing.
 */
const isOwnKey = (own: ResolvedKey, configured: ResolvedKey): boolean =>
  own.toolpathOrgId !== null && own.toolpathOrgId === configured.toolpathOrgId

/**
 * Single-workspace: every request works in the app's one workspace, with the configured key, which
 * Toolpath is asked about on every request, so a key revoked in the portal stops working on its
 * next one.
 *
 * The operator opens it outright, and so does a session signed in to it. A bearer key opens it only
 * when it is a key of the configured key's own Toolpath organization.
 */
export const singleWorkspaceResolver = (configuredApiKey: string): WorkspaceResolver => ({
  resolve: async (principal) => {
    const configured = await resolveOnlyWorkspaceKey(configuredApiKey, { signIn: false })
    const opened = requestWorkspaceOf(configured, configuredApiKey)
    if (configured.outcome !== 'resolved' || principal.kind === 'operator') {
      return opened
    }
    if (principal.kind === 'bearer') {
      const own = await resolveOnlyWorkspaceKey(principal.apiKey, { signIn: false })
      if (own.outcome !== 'resolved') {
        return requestWorkspaceOf(own, principal.apiKey)
      }
      return isOwnKey(own, configured) ? opened : { kind: 'forbidden' }
    }
    return configured.workspace.id === principal.session.workspaceId
      ? opened
      : { kind: 'signed-out' }
  },
})
