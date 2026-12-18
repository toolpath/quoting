import { parseAppUrl } from '../lib/app-url'
import type { WorkspaceAccess } from './workspace-access'

export type { WorkspaceAccess } from './workspace-access'

/**
 * How a quoting server signs people in and which workspace they work in: the `auth` option of
 * `createQuotingServer`. Build the sign-in with the functions below and the workspace access with
 * `singleWorkspace` (`server/auth/single-workspace.ts`); `optionsFromEnv` (`server/options.ts`)
 * builds both from the environment for the app's own entry point.
 *
 * ```ts
 * createQuotingServer({
 *   auth: {
 *     access: singleWorkspace(process.env.TOOLPATH_API_KEY!),
 *     signIn: oidcSignIn({
 *       appUrl: 'https://quotes.shop.example',
 *       issuer: 'https://accounts.google.com',
 *       clientId: '…',
 *       clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
 *       allowedDomains: ['shop.example'],
 *     }),
 *   },
 * })
 * ```
 */
export interface QuotingAuth {
  access: WorkspaceAccess
  signIn: SignIn
}

/**
 * How people sign in. `oidc`: through an OpenID Connect provider such as Google, Okta, Entra or
 * Keycloak. `none`: nobody signs in and whoever reaches the app uses it, behind the operator's own
 * access control. `api-key`: each request brings its own Toolpath key, and a browser pastes one in;
 * only Toolpath's hosted app builds it (its `apiKeySignIn`), and it goes once hosted sign-in is
 * Portal's alone.
 */
export type SignIn =
  | { kind: 'oidc'; oidc: OidcConfig }
  | { kind: 'none'; appUrl: string | null }
  | { kind: 'api-key' }

export type SignInKind = SignIn['kind']

/** An OIDC sign-in, checked and complete. */
export interface OidcConfig {
  /** The provider's issuer URL: discovery is read from beneath it. */
  issuer: string
  clientId: string
  clientSecret: string
  /** Space-separated; `openid email profile` unless given. */
  scopes: string
  /** The app's public address: the session cookie and the same-origin check are built on it. */
  appUrl: string
  /** Where the provider sends people back: `${appUrl}/api/auth/callback`, never from a request. */
  redirectUri: string
  /** Lower-cased addresses and domains allowed in. */
  allowedEmails: ReadonlyArray<string>
  allowedDomains: ReadonlyArray<string>
  /** Anybody the provider signs in, allowlist or not. */
  allowAnyUser: boolean
  /** A plain-http issuer, allowed only beside a plain-http `appUrl`: local development. */
  insecure: boolean
  /** The provider's name on the sign-in button ("Sign in with Toolpath"), or null for none. */
  providerName: string | null
}

/** What `oidcSignIn` takes. Each option's environment variable is named in brackets. */
export interface OidcSignInOptions {
  /** The app's public address (`APP_URL`). Register `${appUrl}/api/auth/callback` with the provider. */
  appUrl: string
  /** The provider's issuer URL (`OIDC_ISSUER`), such as `https://accounts.google.com`. */
  issuer: string
  /** The client the provider registered for this app (`OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`). */
  clientId: string
  clientSecret: string
  /** Space-separated (`OIDC_SCOPES`); `openid email profile` when left out. */
  scopes?: string | undefined
  /** Verified addresses allowed in (`OIDC_ALLOWED_EMAILS`). */
  allowedEmails?: ReadonlyArray<string>
  /** Domains whose verified addresses are allowed in (`OIDC_ALLOWED_DOMAINS`). */
  allowedDomains?: ReadonlyArray<string>
  /** Let in anybody the provider signs in (`OIDC_ALLOW_ANY_USER`). */
  allowAnyUser?: boolean
  /** The provider's name on the sign-in button (`OIDC_PROVIDER_NAME`), such as `Toolpath`. */
  providerName?: string | undefined
}

const DEFAULT_SCOPES = 'openid email profile'

/** Trimmed, lower-cased, blanks dropped. */
const normalized = (values: ReadonlyArray<string> = []): Array<string> =>
  values.map((value) => value.trim().toLowerCase()).filter((value) => value.length > 0)

/** The value trimmed, or null when it is missing or blank. */
const trimmedOrNull = (value: string | undefined): string | null => {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

const requiredOption = (name: string, value: string): string => {
  const present = value.trim()
  if (!present) {
    throw new Error(`oidcSignIn needs ${name}.`)
  }
  return present
}

/** The issuer as a URL, or an error naming the setting. */
const issuerUrl = (issuer: string): URL => {
  try {
    return new URL(issuer)
  } catch (error) {
    throw new Error(
      `The OIDC issuer (issuer, OIDC_ISSUER) must be an http or https URL, not "${issuer}".`,
      { cause: error },
    )
  }
}

/**
 * Whether the issuer may be reached over plain http: only for local development, beside a
 * plain-http app. Anything else must be https.
 */
const isInsecureIssuer = (issuer: string, appUrl: string): boolean => {
  const { protocol } = issuerUrl(issuer)
  if (protocol === 'https:') {
    return false
  }
  if (protocol === 'http:' && appUrl.startsWith('http:')) {
    return true
  }
  throw new Error(
    'The OIDC issuer (issuer, OIDC_ISSUER) must be https. A plain-http issuer is allowed only for local development, beside a plain-http APP_URL.',
  )
}

/** Who may sign in, tidied. Nobody, until an allowlist or `allowAnyUser` says who. */
const whoMaySignIn = (
  options: OidcSignInOptions,
): Pick<OidcConfig, 'allowedEmails' | 'allowedDomains' | 'allowAnyUser'> => {
  const allowedEmails = normalized(options.allowedEmails)
  const allowedDomains = normalized(options.allowedDomains)
  const allowAnyUser = options.allowAnyUser === true
  if (!allowAnyUser && allowedEmails.length === 0 && allowedDomains.length === 0) {
    throw new Error(
      'OIDC sign-in needs to know who may sign in: set OIDC_ALLOWED_EMAILS or OIDC_ALLOWED_DOMAINS (allowedEmails, allowedDomains), or OIDC_ALLOW_ANY_USER=true (allowAnyUser).',
    )
  }
  return { allowedEmails, allowedDomains, allowAnyUser }
}

/**
 * Sign in through an OpenID Connect provider. Quoting does the rest: the login and callback routes
 * (authorization code flow with PKCE), the session cookie, and sign-out.
 *
 * Nobody is let in until the options say who may be: an allowlist of verified addresses or
 * domains, or `allowAnyUser` where the provider itself limits who can sign in.
 */
export const oidcSignIn = (options: OidcSignInOptions): SignIn => {
  const appUrl = parseAppUrl(requiredOption('appUrl', options.appUrl), 'appUrl (APP_URL)')
  const issuer = requiredOption('issuer', options.issuer)
  const allowed = whoMaySignIn(options)
  return {
    kind: 'oidc',
    oidc: {
      issuer,
      clientId: requiredOption('clientId', options.clientId),
      clientSecret: requiredOption('clientSecret', options.clientSecret),
      scopes: trimmedOrNull(options.scopes) ?? DEFAULT_SCOPES,
      appUrl,
      redirectUri: `${appUrl}/api/auth/callback`,
      ...allowed,
      insecure: isInsecureIssuer(issuer, appUrl),
      providerName: trimmedOrNull(options.providerName),
    },
  }
}

/**
 * Nobody signs in (`QUOTING_OPEN_ACCESS=true`): whoever reaches the app uses it. Put it behind your
 * own access control. A request must be sent to `appUrl`'s host (`APP_URL`) or to a loopback name
 * such as localhost, so a page elsewhere cannot use the app through the operator's browser.
 */
export const noSignIn = (options: { appUrl?: string | null | undefined } = {}): SignIn => ({
  kind: 'none',
  appUrl: options.appUrl ? parseAppUrl(options.appUrl, 'appUrl (APP_URL)') : null,
})
