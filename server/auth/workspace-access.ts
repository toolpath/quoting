import type { Context, Hono } from 'hono'
import type { KeyWorkspace, ResolveKeyWorkspace } from '../lib/workspaces'
import type { Admission } from './admission'
import type { Session } from './session-store'
import type { SignIn } from './setup'
import type { WorkspaceResolver } from './types'

/**
 * Which workspace requests work in, and which Toolpath key pays for them: the `access` of
 * `createQuotingServer`'s `auth` option. The app asks it the same questions whatever it is, and
 * never which one it is, so a deployment can bring its own.
 *
 * `singleWorkspace` (`server/auth/single-workspace.ts`) is the app's own. Each method takes the
 * sign-in the workspace access is set up beside, and is called once, at startup.
 */
export interface WorkspaceAccess {
  /** Serves one configured organization: paid into its own Stripe account, never deleted here. */
  readonly servesOne: boolean
  /** Verifies a Toolpath key and finds the workspace it works in here (`resolveKeyWorkspaceBy`). */
  keyWorkspace: ResolveKeyWorkspace
  /** Throws, naming the fix, when people cannot sign in to this workspace access with `signIn`. */
  checkSignIn: (signIn: SignIn) => void
  /** Finds the workspace each request works in, and the key it calls Toolpath with. */
  resolver: (signIn: SignIn) => WorkspaceResolver
  /** Decides which workspace a finished OIDC sign-in opens, or null where none does. */
  admission: (signIn: SignIn) => Admission | null
  /** `GET /api/session` and `POST /api/session`: who is signed in, and signing a pasted key in. */
  session: (signIn: SignIn, deps: SessionDeps) => SessionRoutes
  /**
   * Adds the routes only this workspace access has, such as deleting a workspace where it serves
   * many.
   */
  registerRoutes?: (app: Hono) => void
}

/** The two session routes' answers. */
export interface SessionRoutes {
  /** `GET /api/session`: which workspace the browser works in, or how to sign in. */
  current: (c: Context) => Promise<Response>
  /** `POST /api/session`: signs a pasted Toolpath key in, or refuses one. */
  paste: (c: Context) => Promise<Response>
}

/**
 * What the session routes reach outside themselves, injectable so they can be exercised without a
 * Toolpath account or a database. Production passes the real thing (`sessionDepsOf`).
 */
export interface SessionDeps {
  /**
   * Verify a key with Toolpath and resolve its workspace, as a sign-in
   * (`WorkspaceAccess.keyWorkspace`).
   */
  resolveWorkspace: (apiKey: string) => Promise<KeyWorkspace>
  /** The browser session a request carries, or null for none. */
  sessionOf: (c: Context) => Promise<Session | null>
}
