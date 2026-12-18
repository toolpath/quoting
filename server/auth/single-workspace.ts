import { resolveOnlyWorkspaceKey } from '../lib/only-workspace'
import { singleWorkspaceSessionRoutes } from '../routes/session'
import { singleWorkspaceAdmission } from './admission'
import { singleWorkspaceResolver } from './resolvers'
import type { WorkspaceAccess } from './workspace-access'

/**
 * Everybody works in the app's one workspace (`onlyWorkspace`), and the app calls Toolpath with
 * this key, so its use is charged to the key's Toolpath organization. People sign in with
 * `oidcSignIn`, through any OpenID Connect provider, or nobody does (`noSignIn`); a pasted key
 * would open a second organization, so the `api-key` sign-in is refused.
 */
export const singleWorkspace = (apiKey: string): WorkspaceAccess => {
  const key = apiKey.trim()
  if (!key) {
    throw new Error('singleWorkspace needs a Toolpath API key (TOOLPATH_API_KEY).')
  }
  return {
    servesOne: true,
    keyWorkspace: resolveOnlyWorkspaceKey,
    checkSignIn: (signIn) => {
      if (signIn.kind === 'api-key') {
        throw new Error(
          'A single-workspace app signs people in with oidcSignIn or noSignIn, not with pasted keys.',
        )
      }
    },
    resolver: () => singleWorkspaceResolver(key),
    admission: () => singleWorkspaceAdmission(key),
    session: (signIn, deps) => singleWorkspaceSessionRoutes(key, signIn, deps),
  }
}
