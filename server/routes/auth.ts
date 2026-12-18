import { errorName, log } from '../log'
import type { Context, Hono } from 'hono'
import type { Admission, AdmissionFailure, Admitted } from '../auth/admission'
import {
  LOGIN_ATTEMPT_RATE_LIMIT,
  recentLoginAttempts,
  saveLoginAttempt,
  takeLoginAttempt,
  type LoginAttempt,
} from '../auth/login-attempts'
import {
  finishSignIn,
  isAllowed,
  ProviderUnavailable,
  startSignIn,
  type Identity,
  type SignedIn,
} from '../auth/oidc'
import { isSameOrigin } from '../auth/request-origin'
import type { OidcConfig } from '../auth/setup'
import {
  clearLoginCookie,
  clearSessionCookie,
  readLoginCookie,
  readSessionCookie,
  writeLoginCookie,
  writeSessionCookie,
} from '../auth/session-cookie'
import { createSession, deleteSession } from '../auth/session-store'
import { clientOf } from './http'

/** Why a sign-in came back without one, as the page it returns to reads it: `/?sign_in=<reason>`. */
export type SignInFailure = AdmissionFailure | 'denied' | 'expired' | 'not_allowed' | 'busy'

const MAX_RETURN_TO = 2048

/** A backslash or an ASCII control character (U+0000–U+001F, U+007F). */
const hasBackslashOrControl = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code === 0x5c || code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Where to go after signing in: a path of this app, or `/`. Never another site — not `//evil.com`,
 * not `/\evil.com`, which browsers read as one — so the sign-in cannot be used to send someone
 * elsewhere.
 */
export const safeReturnTo = (value: string | undefined): string => {
  if (
    !value ||
    value.length > MAX_RETURN_TO ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    hasBackslashOrControl(value)
  ) {
    return '/'
  }
  return value
}

const failed = (c: Context, reason: SignInFailure) => c.redirect(`/?sign_in=${reason}`, 302)

/** A step of the callback that ended the sign-in, and why. */
interface Failed {
  failure: SignInFailure
}

const isFailed = (value: object): value is Failed => 'failure' in value

/**
 * The login attempt this callback finishes. Only the browser that started it may finish it, and
 * its login cookie is spent either way.
 */
const attemptOf = async (c: Context, appUrl: string): Promise<LoginAttempt | Failed> => {
  const state = c.req.query('state')
  const attempt = state ? await takeLoginAttempt(state) : null
  const startedHere = Boolean(state) && readLoginCookie(c, appUrl) === state
  clearLoginCookie(c, appUrl)
  if (c.req.query('error')) {
    return { failure: 'denied' }
  }
  if (!attempt || !startedHere) {
    return { failure: 'expired' }
  }
  return attempt
}

/** Who the provider says signed in, when the allowlist lets them in, and any key it granted. */
const identify = async (
  c: Context,
  oidc: OidcConfig,
  attempt: LoginAttempt,
): Promise<SignedIn | Failed> => {
  let signedIn: SignedIn
  try {
    signedIn = await finishSignIn(oidc, new URL(c.req.url).search, attempt)
  } catch (error) {
    if (error instanceof ProviderUnavailable) {
      return { failure: 'unavailable' }
    }
    log.warn('OIDC callback failed', { errorName: errorName(error) })
    return { failure: 'refused' }
  }
  if (!isAllowed(signedIn.identity, oidc)) {
    log.info('OIDC sign-in not on the allowlist', { issuer: signedIn.identity.issuer })
    return { failure: 'not_allowed' }
  }
  return signedIn
}

/**
 * Signs `identity` in to the workspace it was admitted to. A cookie already here belongs to an
 * earlier sign-in: it ends.
 */
const startSession = async (
  c: Context,
  appUrl: string,
  identity: Identity,
  { workspaceId, role }: Admitted,
): Promise<void> => {
  const previous = readSessionCookie(c, appUrl)
  if (previous) {
    await deleteSession(previous)
  }
  const { token, session } = await createSession({
    workspaceId,
    issuer: identity.issuer,
    subject: identity.subject,
    email: identity.email,
    name: identity.name,
    role,
  })
  writeSessionCookie(c, appUrl, token, session.expiresAt)
}

/**
 * Browser sign-in through an OpenID Connect provider (authorization code flow with PKCE).
 *
 * `GET /api/auth/login` sends the browser to the provider; `GET /api/auth/callback` is where the
 * provider sends it back, and starts a session; `POST /api/auth/logout` ends it. Nothing here logs a
 * code, a token, or who signed in.
 */
export const registerAuth = (app: Hono, oidc: OidcConfig, admit: Admission): void => {
  app.get('/api/auth/login', async (c) => {
    c.header('Cache-Control', 'no-store')
    const client = clientOf(c)
    // The browser came here by navigation, so a refusal goes back to the app to be read there.
    if ((await recentLoginAttempts(client)) >= LOGIN_ATTEMPT_RATE_LIMIT) {
      return failed(c, 'busy')
    }
    try {
      const { url, attempt } = await startSignIn(oidc, safeReturnTo(c.req.query('returnTo')), {
        consent: c.req.query('consent') === '1',
      })
      await saveLoginAttempt(attempt, client)
      writeLoginCookie(c, oidc.appUrl, attempt.state)
      return c.redirect(url.href, 302)
    } catch (error) {
      if (error instanceof ProviderUnavailable) {
        return failed(c, 'unavailable')
      }
      throw error
    }
  })

  app.get('/api/auth/callback', async (c) => {
    c.header('Cache-Control', 'no-store')
    const attempt = await attemptOf(c, oidc.appUrl)
    if (isFailed(attempt)) {
      return failed(c, attempt.failure)
    }
    const signedIn = await identify(c, oidc, attempt)
    if (isFailed(signedIn)) {
      return failed(c, signedIn.failure)
    }
    const admitted = await admit(signedIn)
    if (isFailed(admitted)) {
      return failed(c, admitted.failure)
    }
    await startSession(c, oidc.appUrl, signedIn.identity, admitted)
    return c.redirect(attempt.returnTo, 302)
  })

  app.post('/api/auth/logout', async (c) => {
    // Another site must not sign anybody out: the browser would send the cookie along.
    if (!isSameOrigin(c, new URL(oidc.appUrl).origin)) {
      return c.json({ error: 'forbidden', message: 'Sign out from the app itself.' }, 403)
    }
    const token = readSessionCookie(c, oidc.appUrl)
    if (token) {
      await deleteSession(token)
    }
    clearSessionCookie(c, oidc.appUrl)
    return c.body(null, 204)
  })
}
