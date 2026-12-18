import { isAllowed } from './oidc'
import { isSafeMethod, isSameOrigin } from './request-origin'
import { readSessionCookie } from './session-cookie'
import { deleteSession, findSession } from './session-store'
import type { OidcConfig } from './setup'
import type { Authenticator } from './types'

/**
 * Signs a request in by its session cookie.
 *
 * A browser sends the cookie with requests other sites start too (cross-site request forgery), so
 * a request that changes something counts its cookie only when it came from the app's own pages.
 * Otherwise it is treated as carrying no sign-in at all.
 *
 * A session lasts up to a day, so its person is asked about again at each request: one the
 * allowlist has since dropped is signed out, and their session ended, rather than kept until it
 * runs out. Their address was verified to start it (the allowlist admits no other), so it is
 * taken as verified here.
 */
export const sessionAuthenticator = ({
  appUrl,
  allowedEmails,
  allowedDomains,
  allowAnyUser,
}: Pick<
  OidcConfig,
  'appUrl' | 'allowedEmails' | 'allowedDomains' | 'allowAnyUser'
>): Authenticator => {
  const appOrigin = new URL(appUrl).origin
  return {
    authenticate: async (c, lookup = { touch: true }) => {
      const token = readSessionCookie(c, appUrl)
      if (!token) {
        return null
      }
      if (!isSafeMethod(c) && !isSameOrigin(c, appOrigin)) {
        return null
      }
      const session = await findSession(token, lookup)
      if (!session) {
        return null
      }
      const stillAllowed = isAllowed(
        {
          issuer: session.issuer,
          subject: session.subject,
          email: session.email,
          emailVerified: true,
          name: session.name,
        },
        { allowedEmails, allowedDomains, allowAnyUser },
      )
      if (!stillAllowed) {
        await deleteSession(token)
        return null
      }
      return { kind: 'session', session }
    },
  }
}
