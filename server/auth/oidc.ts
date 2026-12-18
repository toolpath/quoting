import { errorName, log } from '../log'
import * as client from 'openid-client'
import type { LoginAttempt } from './login-attempts'
import type { OidcConfig } from './setup'

/** How long a call to the provider may take before it is reported down. */
export const PROVIDER_TIMEOUT_SECONDS = 10

/** Who the provider says signed in. */
export interface Identity {
  issuer: string
  subject: string
  email: string | null
  emailVerified: boolean
  name: string | null
}

/**
 * A finished sign-in: who signed in, and what the provider sent, for a workspace access that reads
 * more than who (`WorkspaceAccess.admission`). `claims` are the checked ID token's; `response` is
 * the token endpoint's whole answer, tokens included. Secrets: never logged.
 */
export interface SignedIn {
  identity: Identity
  claims: Readonly<Record<string, unknown>>
  response: Readonly<Record<string, unknown>>
}

/** The provider could not be reached, or answered something unusable: sign-in answers 503. */
export class ProviderUnavailable extends Error {
  constructor() {
    super('The OIDC provider is unavailable')
    this.name = 'ProviderUnavailable'
  }
}

/** The provider, or the browser, sent back a sign-in that does not check out. */
export class SignInRefused extends Error {
  constructor() {
    super('The OIDC sign-in was refused')
    this.name = 'SignInRefused'
  }
}

/** An OAuth error code such as `invalid_client` (RFC 6749 §5.2): short, lower-case, no spaces. */
export const OAUTH_ERROR_CODE = /^[a-z_]{1,64}$/

/**
 * What a failure says about the provider, for the log: the library's error name and code, the
 * OAuth error the provider answered (`invalid_client` for a wrong client secret), the HTTP status
 * of an error or unexpected answer, and the network error under a failed connection (`ENOTFOUND`
 * for a wrong issuer host). Never a message or description, which may quote what the provider sent.
 */
export const providerFailure = (error: unknown): Record<string, string | number> => {
  const details = { errorName: errorName(error) }
  if (!(error instanceof Error)) {
    return details
  }
  const { code, cause } = error as Error & { code?: unknown; cause?: unknown }
  return {
    ...details,
    ...(typeof code === 'string' ? { code } : {}),
    ...answerDetails(error),
    ...causeDetails(cause),
  }
}

/** What the provider answered: its OAuth error, when it looks like one, and the HTTP status. */
const answerDetails = (error: Error): Record<string, string | number> => {
  if (!(error instanceof client.ResponseBodyError)) {
    return {}
  }
  // The provider writes this field: kept only when it looks like an OAuth error code.
  return {
    ...(OAUTH_ERROR_CODE.test(error.error) ? { providerError: error.error } : {}),
    status: error.status,
  }
}

/** What lies under the failure: an unexpected answer's status, or a network error's code. */
const causeDetails = (cause: unknown): Record<string, string | number> => {
  // An unexpected answer (a wrong issuer path gives 404) keeps the response as its cause.
  const status: Record<string, number> = cause instanceof Response ? { status: cause.status } : {}
  const causeCode =
    typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined
  return { ...status, ...(typeof causeCode === 'string' ? { causeCode } : {}) }
}

let discovered: Promise<client.Configuration> | null = null

/**
 * The provider's configuration, read from its discovery document once and kept. A failed read is
 * forgotten, so the next sign-in asks again instead of failing until a restart.
 */
const providerOf = (oidc: OidcConfig): Promise<client.Configuration> => {
  discovered ??= client
    .discovery(new URL(oidc.issuer), oidc.clientId, oidc.clientSecret, undefined, {
      timeout: PROVIDER_TIMEOUT_SECONDS,
      // oxlint-disable-next-line typescript/no-deprecated -- openid-client marks it deprecated only as a warning sign; it is the only way to reach the plain-HTTP issuer `insecure` allows in local development
      execute: oidc.insecure ? [client.allowInsecureRequests] : [],
    })
    .catch((error: unknown) => {
      discovered = null
      log.error('OIDC discovery failed', { issuer: oidc.issuer, ...providerFailure(error) })
      throw new ProviderUnavailable()
    })
  return discovered
}

/**
 * The provider's discovery document, read once and kept, for a workspace access that needs an
 * endpoint beyond sign-in's. Unreachable is `ProviderUnavailable`.
 */
export const providerMetadata = async (
  oidc: OidcConfig,
): Promise<Readonly<Record<string, unknown>>> => (await providerOf(oidc)).serverMetadata()

/** Forgets the discovered provider, so the next sign-in reads it again. */
export const forgetProvider = (): void => {
  discovered = null
}

/**
 * Reads the provider's discovery document at startup, so a wrong issuer shows in the log before
 * anybody tries to sign in. It only logs: a provider down at startup is asked again at sign-in.
 */
export const checkProvider = async (oidc: OidcConfig): Promise<void> => {
  try {
    await providerOf(oidc)
    log.info('OIDC provider found', { issuer: oidc.issuer })
  } catch (_error) {
    log.warn('OIDC provider not reachable at startup: check OIDC_ISSUER. Sign-in tries again.', {
      issuer: oidc.issuer,
    })
  }
}

/**
 * Starts a sign-in: where to send the browser, and what the callback must check it against. PKCE
 * (S256) ties the code to this attempt, `state` ties the callback to it, and `nonce` ties the ID
 * token to it.
 */
export const startSignIn = async (
  oidc: OidcConfig,
  returnTo: string,
  { consent = false }: { consent?: boolean } = {},
): Promise<{ url: URL; attempt: LoginAttempt }> => {
  const provider = await providerOf(oidc)
  const attempt: LoginAttempt = {
    state: client.randomState(),
    codeVerifier: client.randomPKCECodeVerifier(),
    nonce: client.randomNonce(),
    returnTo,
  }
  const url = client.buildAuthorizationUrl(provider, {
    redirect_uri: oidc.redirectUri,
    scope: oidc.scopes,
    code_challenge: await client.calculatePKCECodeChallenge(attempt.codeVerifier),
    code_challenge_method: 'S256',
    state: attempt.state,
    nonce: attempt.nonce,
    // A provider that grants something only on approval asks for that approval again.
    ...(consent ? { prompt: 'consent' } : {}),
  })
  return { url, attempt }
}

/** A claim's text, trimmed, or null where it is missing, blank or not text. */
export const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

type Tokens = Awaited<ReturnType<typeof client.authorizationCodeGrant>>

/**
 * Exchanges the callback's code for tokens and checks the ID token (signature, issuer, audience,
 * expiry, nonce). `search` is read against the configured redirect URI, never the request's own
 * URL, which is the internal one behind a proxy.
 */
const exchangeCode = async (
  provider: client.Configuration,
  oidc: OidcConfig,
  search: string,
  attempt: LoginAttempt,
): Promise<Tokens> => {
  try {
    return await client.authorizationCodeGrant(provider, new URL(`${oidc.redirectUri}${search}`), {
      pkceCodeVerifier: attempt.codeVerifier,
      expectedState: attempt.state,
      expectedNonce: attempt.nonce,
      idTokenExpected: true,
    })
  } catch (error) {
    // Its name, code and OAuth error say why (a bad state, a wrong client secret…); its messages
    // may quote what the provider sent, so they stay out of the log.
    log.warn('OIDC sign-in refused', providerFailure(error))
    throw new SignInRefused()
  }
}

/** The userinfo profile, read only when the ID token carries no email; null when not read. */
const userInfoOf = async (
  provider: client.Configuration,
  tokens: Tokens,
  claims: client.IDToken,
): Promise<client.UserInfoResponse | null> => {
  if (text(claims.email) !== null || !tokens.access_token) {
    return null
  }
  return client.fetchUserInfo(provider, tokens.access_token, claims.sub).catch((error: unknown) => {
    log.warn('OIDC userinfo failed', { errorName: errorName(error) })
    return null
  })
}

/** Finishes a sign-in at the callback: who the provider says signed in, and what it sent. */
export const finishSignIn = async (
  oidc: OidcConfig,
  search: string,
  attempt: LoginAttempt,
): Promise<SignedIn> => {
  const provider = await providerOf(oidc)
  const tokens = await exchangeCode(provider, oidc, search, attempt)
  const claims = tokens.claims()
  if (!claims) {
    throw new SignInRefused()
  }
  const source = (await userInfoOf(provider, tokens, claims)) ?? claims
  return {
    identity: {
      issuer: claims.iss,
      subject: claims.sub,
      email: text(source.email)?.toLowerCase() ?? null,
      emailVerified: source.email_verified === true,
      name: text(source.name),
    },
    claims,
    response: tokens,
  }
}

/**
 * Whether `identity` may sign in: anybody with `OIDC_ALLOW_ANY_USER`, otherwise only a verified
 * email that is on the allowlist or at an allowed domain. An unverified address is never trusted:
 * some providers let a user type in any address they like. A provider that sends no
 * `email_verified` claim at all (Microsoft Entra ID, for one) therefore needs
 * `OIDC_ALLOW_ANY_USER`, with the provider itself limited to the people who may sign in.
 */
export const isAllowed = (
  identity: Identity,
  oidc: Pick<OidcConfig, 'allowedEmails' | 'allowedDomains' | 'allowAnyUser'>,
): boolean => {
  if (oidc.allowAnyUser) {
    return true
  }
  if (!identity.email || !identity.emailVerified) {
    return false
  }
  const domain = identity.email.slice(identity.email.lastIndexOf('@') + 1)
  return oidc.allowedEmails.includes(identity.email) || oidc.allowedDomains.includes(domain)
}
