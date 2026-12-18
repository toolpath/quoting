import { log } from '../log'
import { resolveOnlyWorkspaceKey, SeveralWorkspaces } from '../lib/only-workspace'
import type { KeyWorkspace } from '../lib/workspaces'
import type { SignedIn } from './oidc'

/**
 * Why a finished sign-in opens no workspace, as the sign-in page reads it. `misconfigured` is
 * the configured key not working; `set_up_wrong` is any other fault of the app's setup, which the
 * admission logs (the page only points at the logs).
 */
export type AdmissionFailure =
  | 'misconfigured'
  | 'set_up_wrong'
  | 'unavailable'
  | 'refused'
  | 'admin_needed'

/** The workspace a signed-in person works in, and their role there. */
export interface Admitted {
  workspaceId: string
  role: 'admin' | 'member'
}

export interface Refused {
  failure: AdmissionFailure
}

/** Decides, at the callback, which workspace a finished sign-in opens. */
export type Admission = (signedIn: SignedIn) => Promise<Admitted | Refused>

/**
 * The app's one workspace, opened by the configured key as a sign-in. A database that holds more
 * than one workspace (`SeveralWorkspaces`) is the operator's to fix: logged with the fix, and null
 * here.
 */
const signInToOnlyWorkspace = async (configuredApiKey: string): Promise<KeyWorkspace | null> => {
  try {
    return await resolveOnlyWorkspaceKey(configuredApiKey, { signIn: true })
  } catch (error) {
    if (!(error instanceof SeveralWorkspaces)) {
      throw error
    }
    log.error(error.message)
    return null
  }
}

/**
 * Single-workspace: everybody who signs in works in the app's one workspace, as an admin. Resolved
 * as a sign-in, so the workspace's last sign-in is stamped and its defaults made.
 */
export const singleWorkspaceAdmission =
  (configuredApiKey: string): Admission =>
  async () => {
    const resolved = await signInToOnlyWorkspace(configuredApiKey)
    if (!resolved) {
      return { failure: 'set_up_wrong' }
    }
    if (resolved.outcome === 'resolved') {
      return { workspaceId: resolved.workspace.id, role: 'admin' }
    }
    if (resolved.outcome === 'rejected') {
      // The operator's key, not the visitor: signing in again cannot help, so it is not offered.
      log.error('TOOLPATH_API_KEY was rejected at sign-in', { status: resolved.status })
      return { failure: 'misconfigured' }
    }
    return { failure: 'unavailable' }
  }
