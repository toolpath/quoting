import { log } from '../log'
import type { Context, Hono } from 'hono'
import { authenticate } from '../auth'
import { WRONG_ADDRESS } from '../auth/authenticators'
import type { Session } from '../auth/session-store'
import type { QuotingAuth, SignIn } from '../auth/setup'
import type { SessionDeps, SessionRoutes, WorkspaceAccess } from '../auth/workspace-access'
import { SeveralWorkspaces } from '../lib/only-workspace'
import { toWorkspaceSummary, type KeyWorkspace, type WorkspaceSummary } from '../lib/workspaces'
import type { KeyStatus } from '../lib/verify-key'
import { VERIFICATION_UNAVAILABLE } from './http'

export type { SessionDeps } from '../auth/workspace-access'

/** How the browser signs in, and out: what the app shows around its pages. */
export type SessionAuth =
  | { kind: 'api-key' }
  | { kind: 'none' }
  | { kind: 'oidc'; loginUrl: string; logoutUrl: string; providerName: string | null }

/** Who is signed in through OIDC, as the provider named them. */
export interface SessionUser {
  email: string | null
  name: string | null
}

/**
 * Whether the app serves one configured organization, or many (`WorkspaceAccess.servesOne`).
 */
export type SessionMode = 'single-tenant' | 'multi-tenant'

export interface SessionResponse {
  mode: SessionMode
  workspace: WorkspaceSummary
  auth: SessionAuth
  user?: SessionUser
}

/** `GET /api/session` with OIDC and no session: where the browser goes to sign in. */
const LOGIN_URL = '/api/auth/login'

/** The answer before an OIDC sign-in: where to go, and the provider's name for the button. */
export const signInRequired = (providerName: string | null) =>
  ({
    error: 'unauthorized',
    message: 'Sign in to continue.',
    loginUrl: LOGIN_URL,
    providerName,
  }) as const

/** How `signIn` signs the browser in and out, as `GET /api/session` reports it. */
export const authOf = (signIn: SignIn): SessionAuth =>
  signIn.kind === 'oidc'
    ? {
        kind: 'oidc',
        loginUrl: LOGIN_URL,
        logoutUrl: '/api/auth/logout',
        providerName: signIn.oidc.providerName,
      }
    : { kind: signIn.kind }

export interface SessionError {
  error: string
  status?: KeyStatus
  message: string
}

/**
 * The refusal of a pasted key in a single-workspace app, which serves one organization and no
 * other.
 */
const SINGLE_TENANT_REFUSAL: SessionError = {
  error: 'single_tenant',
  message: 'This app is configured with its own API key and does not accept sign-ins.',
}

/**
 * A configured key that does not work is an operator's problem, not a visitor's: there is no form
 * to fall back to and nothing they could do about it. Reported as a server fault, with the
 * environment variable named, so it reads as the misconfiguration it is.
 */
const reportConfiguredKeyRejected = (status: KeyStatus): SessionError => {
  log.error('TOOLPATH_API_KEY was rejected by Toolpath', { status })
  return {
    error: 'configured_key_rejected',
    status,
    message: `The API key this app is configured with is ${status}. Set a working TOOLPATH_API_KEY and restart.`,
  }
}

/**
 * A database that holds more than one workspace is the operator's problem too
 * (`SeveralWorkspaces`): the app cannot say which is its own, and its message names the fix.
 */
const reportSeveralWorkspaces = (error: SeveralWorkspaces): SessionError => {
  log.error(error.message)
  return { error: 'several_workspaces', message: error.message }
}

/** The app's one workspace as a sign-in opens it, or the operator's fault that keeps it shut. */
const openOnlyWorkspace = async (
  apiKey: string,
  deps: SessionDeps,
): Promise<KeyWorkspace | SessionError> => {
  try {
    return await deps.resolveWorkspace(apiKey)
  } catch (error) {
    if (!(error instanceof SeveralWorkspaces)) {
      throw error
    }
    return reportSeveralWorkspaces(error)
  }
}

/**
 * `GET /api/session` in a single-workspace app: the app's one workspace, so the browser never shows
 * a key form. With OIDC, nothing about it is shown before signing in.
 */
const singleWorkspaceSession = async (
  c: Context,
  apiKey: string,
  signIn: SignIn,
  deps: SessionDeps,
) => {
  const providerName = providerNameOf(signIn)
  const usesOidc = signIn.kind === 'oidc'
  // Nobody signs in here, so a browser that is refused is at an address the app does not serve.
  if (signIn.kind === 'none' && (await authenticate(c)) === null) {
    return c.json(WRONG_ADDRESS, 403)
  }
  const session = usesOidc ? await deps.sessionOf(c) : null
  if (usesOidc && !session) {
    return c.json(signInRequired(providerName), 401)
  }
  const result = await openOnlyWorkspace(apiKey, deps)
  if ('error' in result) {
    return c.json<SessionError>(result, 500)
  }
  if (result.outcome === 'unavailable') {
    return c.json<SessionError>(VERIFICATION_UNAVAILABLE, 503)
  }
  if (result.outcome === 'rejected') {
    return c.json<SessionError>(reportConfiguredKeyRejected(result.status), 500)
  }
  // A session of a workspace this database no longer holds signs in again.
  if (session && session.workspaceId !== result.workspace.id) {
    return c.json(signInRequired(providerName), 401)
  }
  return c.json<SessionResponse>(oneWorkspaceAnswer('single-tenant', result, signIn, session))
}

/** The provider's name for the sign-in button, or null without OIDC or a name. */
export const providerNameOf = (signIn: SignIn): string | null =>
  signIn.kind === 'oidc' ? signIn.oidc.providerName : null

/** The one workspace a browser works in, and who signed in to it. */
export const oneWorkspaceAnswer = (
  mode: SessionMode,
  { workspace, keyStart }: { workspace: KeyWorkspaceResolved['workspace']; keyStart: string },
  signIn: SignIn,
  session: Session | null,
): SessionResponse => ({
  mode,
  workspace: toWorkspaceSummary(workspace, keyStart),
  auth: authOf(signIn),
  ...(session ? { user: { email: session.email, name: session.name } } : {}),
})

type KeyWorkspaceResolved = Extract<KeyWorkspace, { outcome: 'resolved' }>

/** A pasted key, refused: the app does not sign pasted keys in. */
export const refusePastedKey =
  (refusal: SessionError) =>
  (c: Context): Promise<Response> =>
    Promise.resolve(c.json<SessionError>(refusal, 403))

/**
 * A single-workspace app's session routes: the configured organization, so the browser never shows
 * a key form, and no pasted key, which would open a second organization in an app that serves one.
 */
export const singleWorkspaceSessionRoutes = (
  apiKey: string,
  signIn: SignIn,
  deps: SessionDeps,
): SessionRoutes => ({
  current: (c) => singleWorkspaceSession(c, apiKey, signIn, deps),
  paste: refusePastedKey(SINGLE_TENANT_REFUSAL),
})

/**
 * The session routes, answered by the workspace access (`WorkspaceAccess.session`). `GET
 * /api/session` is what the browser asks first: which workspace it works in, or how to sign in.
 * `POST /api/session` signs a pasted key in, where the workspace access takes one.
 *
 * A key is verified with Toolpath on every call, not only the first, and so is every data request
 * (`workspaceForRequest`): both go through the workspace access's `keyWorkspace`, so a configured
 * key and a pasted one are admitted on identical terms. Only how a rejection is *reported* differs
 * between the two routes.
 */
export const registerSession = (app: Hono, auth: QuotingAuth, deps: SessionDeps): void => {
  const routes = auth.access.session(auth.signIn, deps)
  app.get('/api/session', (c) => routes.current(c))
  app.post('/api/session', (c) => routes.paste(c))
}

/** What the session routes reach outside themselves in production: `access`'s own key check. */
export const sessionDepsOf = (access: WorkspaceAccess): SessionDeps => ({
  resolveWorkspace: (apiKey) => access.keyWorkspace(apiKey, { signIn: true }),
  sessionOf: async (c) => {
    const principal = await authenticate(c)
    return principal?.kind === 'session' ? principal.session : null
  },
})
