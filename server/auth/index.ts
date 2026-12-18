import { log } from '../log'
import type { Context } from 'hono'
import type { RequestWorkspace } from '../lib/authorize'
import { apiKeyAuthenticator, firstOf, operatorAuthenticator } from './authenticators'
import { forgetProvider } from './oidc'
import { sessionAuthenticator } from './session-authenticator'
import type { SessionLookup } from './session-store'
import type { QuotingAuth } from './setup'
import type { Authenticator, Principal, Refusal, WorkspaceResolver } from './types'

/**
 * How this server signs requests in, set once by `createQuotingServer` from its options. The
 * sign-in says who sent a request: with OIDC a browser by its session cookie and a script by its
 * key, with no sign-in everybody as the operator, and otherwise each request by its own key. The
 * workspace access says which workspace that is (`WorkspaceAccess.resolver`).
 */
interface InstalledAuth {
  auth: QuotingAuth
  authenticator: Authenticator
  resolver: WorkspaceResolver
}

let installed: InstalledAuth | null = null

const authenticatorFor = ({ signIn }: QuotingAuth): Authenticator => {
  if (signIn.kind === 'oidc') {
    return firstOf(apiKeyAuthenticator, sessionAuthenticator(signIn.oidc))
  }
  if (signIn.kind === 'none') {
    return operatorAuthenticator(signIn.appUrl)
  }
  return apiKeyAuthenticator
}

/**
 * Sets how requests sign in, refusing a sign-in that does not fit the workspace access. One server
 * per process: a second call replaces the first's setup for every request, which only tests do.
 */
export const installAuth = (auth: QuotingAuth): void => {
  auth.access.checkSignIn(auth.signIn)
  if (auth.signIn.kind === 'none') {
    log.warn('Quoting runs with no sign-in: whoever reaches it uses it')
  }
  // A provider discovered for an earlier setup is not this one's.
  forgetProvider()
  installed = {
    auth,
    authenticator: authenticatorFor(auth),
    resolver: auth.access.resolver(auth.signIn),
  }
}

const current = (): InstalledAuth => {
  if (!installed) {
    throw new Error('No sign-in is set up: build the server with createQuotingServer.')
  }
  return installed
}

/** How this server signs requests in (`none` is open access, where nobody signs in), once set up. */
export const signInKind = (): QuotingAuth['signIn']['kind'] | null =>
  installed?.auth.signIn.kind ?? null

export const authenticate = (c: Context, lookup?: SessionLookup): Promise<Principal | null> =>
  current().authenticator.authenticate(c, lookup)

export const resolveWorkspace = (principal: Principal): Promise<RequestWorkspace | Refusal> =>
  current().resolver.resolve(principal)

export type { Principal, Refusal } from './types'
