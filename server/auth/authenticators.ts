import type { Context } from 'hono'
import { isOwnHost, isSafeMethod, isSameOrigin, ownOriginOf } from './request-origin'
import type { Authenticator } from './types'

const BEARER = 'Bearer '

/** The token of a `Bearer` `Authorization` header, or null when there is none. */
export const bearerOf = (c: Context): string | null => {
  const header = c.req.header('Authorization') ?? ''
  const token = header.startsWith(BEARER) ? header.slice(BEARER.length).trim() : ''
  return token || null
}

/** A browser or script that sends its own Toolpath API key with every request. */
export const apiKeyAuthenticator: Authenticator = {
  authenticate: (c) => {
    const apiKey = bearerOf(c)
    return Promise.resolve(apiKey ? { kind: 'bearer', apiKey } : null)
  },
}

/**
 * What a request is told that no sign-in would admit, where nobody signs in: it was not sent to
 * the app's own address, so it is nobody's (`operatorAuthenticator`).
 */
export const WRONG_ADDRESS = {
  error: 'wrong_address',
  message: 'Open the app at its own address: the one APP_URL names, or localhost.',
} as const

/**
 * Nobody signs in: a request is the operator's, whatever key it sends. Only for a single-workspace
 * deployment, where the configured key, not the request, names the organization.
 *
 * Any page the operator's browser opens can send requests to the app too, so the request must be
 * sent to the app's own address (`appUrl`'s host, or a loopback name such as localhost), and one
 * that changes something must come from the app's own pages. Otherwise it is nobody's.
 */
export const operatorAuthenticator = (appUrl: string | null): Authenticator => {
  const isOwnPage = (c: Context): boolean =>
    (appUrl !== null && isSameOrigin(c, new URL(appUrl).origin)) || isSameOrigin(c, ownOriginOf(c))
  return {
    authenticate: (c) => {
      const isOperator = isOwnHost(c, appUrl) && (isSafeMethod(c) || isOwnPage(c))
      return Promise.resolve(isOperator ? { kind: 'operator' } : null)
    },
  }
}

/** Signs a request in by the first of `authenticators` that recognizes it. */
export const firstOf = (...authenticators: Array<Authenticator>): Authenticator => ({
  authenticate: async (c, lookup) => {
    for (const authenticator of authenticators) {
      const principal = await authenticator.authenticate(c, lookup)
      if (principal) {
        return principal
      }
    }
    return null
  },
})
