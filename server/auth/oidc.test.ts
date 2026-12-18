import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OidcConfig } from './setup'
import type * as OpenidClientModule from 'openid-client'

const mocks = vi.hoisted(() => ({
  discovery: vi.fn(),
  authorizationCodeGrant: vi.fn(),
  fetchUserInfo: vi.fn(),
}))
vi.mock('openid-client', async (importOriginal) => ({
  ...(await importOriginal<typeof OpenidClientModule>()),
  discovery: mocks.discovery,
  authorizationCodeGrant: mocks.authorizationCodeGrant,
  fetchUserInfo: mocks.fetchUserInfo,
}))

const mockLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const { installLogger } = await import('../log')
installLogger(mockLogger)

const { Configuration, ResponseBodyError } = await import('openid-client')
const {
  checkProvider,
  finishSignIn,
  forgetProvider,
  isAllowed,
  providerFailure,
  ProviderUnavailable,
  SignInRefused,
  startSignIn,
} = await import('./oidc')

const OIDC: OidcConfig = {
  issuer: 'https://idp.example.com',
  clientId: 'quoting',
  clientSecret: 'secret',
  scopes: 'openid email profile',
  appUrl: 'https://quotes.example.com',
  redirectUri: 'https://quotes.example.com/api/auth/callback',
  allowedEmails: ['ada@elsewhere.example'],
  allowedDomains: ['example.com'],
  allowAnyUser: false,
  insecure: false,
  providerName: null,
}

const PROVIDER = new Configuration(
  {
    issuer: 'https://idp.example.com',
    authorization_endpoint: 'https://idp.example.com/authorize',
    token_endpoint: 'https://idp.example.com/token',
  },
  'quoting',
  'secret',
)

const ATTEMPT = { state: 'st', codeVerifier: 'verifier', nonce: 'nn', returnTo: '/' }

const IDENTITY = {
  issuer: 'https://idp.example.com',
  subject: 'u1',
  email: 'ada@example.com',
  emailVerified: true,
  name: 'Ada',
}

/** A token response whose ID token carries `claims`, with any other fields `extra` names. */
const tokensWith = (
  claims: Record<string, unknown> | undefined,
  accessToken = 'at',
  extra: Record<string, unknown> = {},
) => ({
  access_token: accessToken,
  claims: () => claims,
  ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  forgetProvider()
  mocks.discovery.mockResolvedValue(PROVIDER)
})

describe('startSignIn', () => {
  it('sends the browser to the provider with PKCE, state and nonce', async () => {
    const { url, attempt } = await startSignIn(OIDC, '/quotes/1')

    expect(url.origin + url.pathname).toBe('https://idp.example.com/authorize')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'quoting',
      response_type: 'code',
      redirect_uri: OIDC.redirectUri,
      scope: 'openid email profile',
      code_challenge_method: 'S256',
      state: attempt.state,
      nonce: attempt.nonce,
    })
    expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/)
    expect(url.searchParams.get('code_challenge')).not.toBe(attempt.codeVerifier)
    expect(attempt.returnTo).toBe('/quotes/1')
  })

  it('asks for the person’s approval again only when asked to', async () => {
    const plain = await startSignIn(OIDC, '/')
    const again = await startSignIn(OIDC, '/', { consent: true })

    expect(plain.url.searchParams.has('prompt')).toBe(false)
    expect(again.url.searchParams.get('prompt')).toBe('consent')
  })

  it('reads the discovery document once', async () => {
    await startSignIn(OIDC, '/')
    await startSignIn(OIDC, '/')

    expect(mocks.discovery).toHaveBeenCalledOnce()
  })

  it('reports the provider down, and asks again at the next sign-in', async () => {
    mocks.discovery.mockRejectedValueOnce(new Error('ECONNREFUSED'))

    await expect(startSignIn(OIDC, '/')).rejects.toBeInstanceOf(ProviderUnavailable)
    await expect(startSignIn(OIDC, '/')).resolves.toBeDefined()
    expect(mocks.discovery).toHaveBeenCalledTimes(2)
  })
})

describe('finishSignIn', () => {
  it('checks the callback against the attempt, read against the configured redirect URI', async () => {
    mocks.authorizationCodeGrant.mockResolvedValue(
      tokensWith({
        iss: IDENTITY.issuer,
        sub: 'u1',
        email: 'Ada@Example.com',
        email_verified: true,
        name: 'Ada',
      }),
    )

    expect((await finishSignIn(OIDC, '?code=c&state=st', ATTEMPT)).identity).toEqual(IDENTITY)
    const [, currentUrl, checks] = mocks.authorizationCodeGrant.mock.calls[0]!
    expect(String(currentUrl)).toBe(`${OIDC.redirectUri}?code=c&state=st`)
    expect(checks).toEqual({
      pkceCodeVerifier: 'verifier',
      expectedState: 'st',
      expectedNonce: 'nn',
      idTokenExpected: true,
    })
    expect(mocks.fetchUserInfo).not.toHaveBeenCalled()
  })

  it('reads the email from userinfo where the ID token carries none', async () => {
    mocks.authorizationCodeGrant.mockResolvedValue(tokensWith({ iss: IDENTITY.issuer, sub: 'u1' }))
    mocks.fetchUserInfo.mockResolvedValue({
      sub: 'u1',
      email: 'ada@example.com',
      email_verified: true,
      name: 'Ada',
    })

    expect((await finishSignIn(OIDC, '?code=c&state=st', ATTEMPT)).identity).toEqual(IDENTITY)
    expect(mocks.fetchUserInfo).toHaveBeenCalledWith(PROVIDER, 'at', 'u1')
  })

  it('hands on the ID token’s claims and the token endpoint’s whole answer, for the workspace access', async () => {
    const claims = { iss: IDENTITY.issuer, sub: 'u1', email: 'ada@example.com', org_id: 'p1' }
    const tokens = tokensWith(claims, 'at', { toolpath_api_key: 'tp_granted' })
    mocks.authorizationCodeGrant.mockResolvedValue(tokens)

    const signedIn = await finishSignIn(OIDC, '?code=c&state=st', ATTEMPT)

    expect(signedIn.claims).toEqual(claims)
    expect(signedIn.response).toMatchObject({ access_token: 'at', toolpath_api_key: 'tp_granted' })
  })

  it('refuses a callback the library refuses', async () => {
    mocks.authorizationCodeGrant.mockRejectedValue(new Error('state mismatch'))

    await expect(finishSignIn(OIDC, '?code=c&state=x', ATTEMPT)).rejects.toBeInstanceOf(
      SignInRefused,
    )
  })

  it('refuses a token response with no ID token', async () => {
    mocks.authorizationCodeGrant.mockResolvedValue(tokensWith(undefined))

    await expect(finishSignIn(OIDC, '?code=c&state=st', ATTEMPT)).rejects.toBeInstanceOf(
      SignInRefused,
    )
  })
})

describe('isAllowed', () => {
  it.each(['ada@example.com', 'ada@elsewhere.example'])('lets in %s, on the allowlist', (email) => {
    expect(isAllowed({ ...IDENTITY, email }, OIDC)).toBe(true)
  })

  it.each([
    ['another domain', { email: 'eve@evil.example' }],
    ['a subdomain', { email: 'eve@sub.example.com' }],
    ['a look-alike domain', { email: 'eve@notexample.com' }],
    ['an unverified address', { emailVerified: false }],
    ['no address', { email: null }],
  ])('keeps out %s', (_, change) => {
    expect(isAllowed({ ...IDENTITY, ...change }, OIDC)).toBe(false)
  })

  it('lets in anybody the provider signs in with OIDC_ALLOW_ANY_USER', () => {
    expect(isAllowed({ ...IDENTITY, email: null }, { ...OIDC, allowAnyUser: true })).toBe(true)
  })
})

describe('providerFailure', () => {
  it('names the OAuth error the provider answered, such as a wrong client secret', () => {
    const response = new Response('{}', { status: 401 })
    const error = new ResponseBodyError('server responded with an error in the response body', {
      cause: { error: 'invalid_client', error_description: 'secret mismatch for ada' },
      response,
    })

    const details = providerFailure(error)

    expect(details).toMatchObject({
      errorName: 'ResponseBodyError',
      providerError: 'invalid_client',
      status: 401,
    })
    // The description may quote what the provider sent: it stays out of the log.
    expect(JSON.stringify(details)).not.toContain('ada')
  })

  it('names the network error under a provider that could not be reached', () => {
    const error = new TypeError('fetch failed', {
      cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }),
    })

    expect(providerFailure(error)).toEqual({ errorName: 'TypeError', causeCode: 'ENOTFOUND' })
  })

  it('gives the status of an unexpected answer, such as a wrong issuer path', () => {
    const error = Object.assign(
      new Error('unexpected HTTP response status code', {
        cause: new Response('', { status: 404 }),
      }),
      { code: 'OAUTH_RESPONSE_IS_NOT_CONFORM' },
    )

    expect(providerFailure(error)).toMatchObject({
      code: 'OAUTH_RESPONSE_IS_NOT_CONFORM',
      status: 404,
    })
  })
})

describe('checkProvider', () => {
  it('logs a provider found at startup', async () => {
    mocks.discovery.mockResolvedValue(PROVIDER)

    await checkProvider(OIDC)

    expect(mockLogger.info).toHaveBeenCalledWith('OIDC provider found', { issuer: OIDC.issuer })
  })

  it('warns, naming the issuer, about a provider it cannot reach, and never throws', async () => {
    mocks.discovery.mockRejectedValue(new TypeError('fetch failed'))

    await expect(checkProvider(OIDC)).resolves.toBeUndefined()

    expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringMatching(/OIDC_ISSUER/), {
      issuer: OIDC.issuer,
    })
  })
})

describe('providerFailure, with an error field that is not a code', () => {
  it('leaves out what the provider wrote', () => {
    const error = new ResponseBodyError('server responded with an error in the response body', {
      cause: { error: 'Something went wrong for ada@example.com' },
      response: new Response('{}', { status: 400 }),
    })

    expect(providerFailure(error)).toEqual({
      errorName: 'ResponseBodyError',
      code: 'OAUTH_RESPONSE_BODY_ERROR',
      status: 400,
    })
  })
})
