import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'

const NAME = 'quoting_session'

/**
 * Over https the cookie is `__Host-` prefixed, which a browser keeps only when it is Secure, on
 * path `/` and for this exact host. A plain-http `APP_URL` (local development) gets the plain name.
 */
const prefixFor = (appUrl: string) => (appUrl.startsWith('https:') ? 'host' : undefined)

/** `prefixFor` as cookie options: no `prefix` key at all for a plain name. */
const prefixOption = (appUrl: string): { prefix?: 'host' } => {
  const prefix = prefixFor(appUrl)
  return prefix === undefined ? {} : { prefix }
}

export const readSessionCookie = (c: Context, appUrl: string): string | undefined =>
  getCookie(c, NAME, prefixFor(appUrl))

/**
 * HttpOnly so page scripts cannot read it. SameSite=Lax: sent on a top-level navigation back from
 * the identity provider, never on another site's POST.
 */
export const writeSessionCookie = (
  c: Context,
  appUrl: string,
  token: string,
  expiresAt: Date,
): void => {
  setCookie(c, NAME, token, {
    httpOnly: true,
    secure: appUrl.startsWith('https:'),
    sameSite: 'Lax',
    path: '/',
    expires: expiresAt,
    ...prefixOption(appUrl),
  })
}

export const clearSessionCookie = (c: Context, appUrl: string): void => {
  deleteCookie(c, NAME, {
    path: '/',
    secure: appUrl.startsWith('https:'),
    ...prefixOption(appUrl),
  })
}

const LOGIN_NAME = 'quoting_login'

/** As long as a sign-in may stay at the provider (`LOGIN_ATTEMPT_LIFETIME`). */
const LOGIN_MAX_AGE_SECONDS = 10 * 60

/**
 * The `state` of the sign-in this browser started. The callback requires it, so a callback URL
 * carried to another browser (login cross-site request forgery) starts no session there.
 */
export const writeLoginCookie = (c: Context, appUrl: string, state: string): void => {
  setCookie(c, LOGIN_NAME, state, {
    httpOnly: true,
    secure: appUrl.startsWith('https:'),
    sameSite: 'Lax',
    path: '/',
    maxAge: LOGIN_MAX_AGE_SECONDS,
    ...prefixOption(appUrl),
  })
}

export const readLoginCookie = (c: Context, appUrl: string): string | undefined =>
  getCookie(c, LOGIN_NAME, prefixFor(appUrl))

export const clearLoginCookie = (c: Context, appUrl: string): void => {
  deleteCookie(c, LOGIN_NAME, {
    path: '/',
    secure: appUrl.startsWith('https:'),
    ...prefixOption(appUrl),
  })
}
