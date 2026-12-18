import type { Context } from 'hono'
import type { RequestWorkspace } from '../lib/authorize'
import type { KeyStatus } from '../lib/verify-key'
import type { Session, SessionLookup } from './session-store'

/**
 * Who sent a request, before anything is known about the workspace it belongs to.
 *
 * `bearer` carries a Toolpath API key in its `Authorization` header. `session` carries the cookie of
 * a browser sign-in. `operator` is a request to a deployment that asks nobody to sign in: whoever
 * reaches it is treated as the person running it.
 */
export type Principal =
  | { kind: 'bearer'; apiKey: string }
  | { kind: 'session'; session: Session }
  | { kind: 'operator' }

/**
 * Why a principal opens no workspace. `rejected`: Toolpath refused its key. `unavailable`:
 * Toolpath could not say. `forbidden`: a working key of another organization than the one this
 * deployment serves. `signed-out`: a session that no longer opens anything, to sign in again.
 */
export type Refusal =
  | { kind: 'rejected'; status: KeyStatus }
  | { kind: 'unavailable' }
  | { kind: 'forbidden' }
  | { kind: 'signed-out' }

/**
 * Says who sent a request, or null when it carries nothing that says. `lookup` says whether this
 * counts as using a session; a request does, unless its caller says otherwise.
 */
export interface Authenticator {
  authenticate: (c: Context, lookup?: SessionLookup) => Promise<Principal | null>
}

/** Finds the workspace a principal works in, and the Toolpath credential it calls with. */
export interface WorkspaceResolver {
  resolve: (principal: Principal) => Promise<RequestWorkspace | Refusal>
}
