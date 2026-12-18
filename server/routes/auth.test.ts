import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Admission } from '../auth/admission'
import type { OidcConfig } from '../auth/setup'
import type * as OidcModule from '../auth/oidc'
import type * as OnlyWorkspaceModule from '../lib/only-workspace'

const mocks = vi.hoisted(() => ({
  recentLoginAttempts: vi.fn(),
  saveLoginAttempt: vi.fn(),
  takeLoginAttempt: vi.fn(),
  startSignIn: vi.fn(),
  finishSignIn: vi.fn(),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  resolveKeyWorkspace: vi.fn(),
}))
vi.mock('../auth/login-attempts', () => ({
  LOGIN_ATTEMPT_RATE_LIMIT: 60,
  recentLoginAttempts: mocks.recentLoginAttempts,
  saveLoginAttempt: mocks.saveLoginAttempt,
  takeLoginAttempt: mocks.takeLoginAttempt,
}))
vi.mock('../auth/oidc', async (importOriginal) => ({
  ...(await importOriginal<typeof OidcModule>()),
  startSignIn: mocks.startSignIn,
  finishSignIn: mocks.finishSignIn,
}))
vi.mock('../auth/session-store', () => ({
  createSession: mocks.createSession,
  deleteSession: mocks.deleteSession,
}))
vi.mock('../lib/only-workspace', async (importOriginal) => ({
  ...(await importOriginal<typeof OnlyWorkspaceModule>()),
  resolveOnlyWorkspaceKey: mocks.resolveKeyWorkspace,
}))

const { ProviderUnavailable, SignInRefused } = await import('../auth/oidc')
const { singleWorkspaceAdmission } = await import('../auth/admission')
const { SeveralWorkspaces } = await import('../lib/only-workspace')
const { log } = await import('../log')
const { registerAuth, safeReturnTo } = await import('./auth')

const APP = 'https://quotes.example.com'
const OIDC: OidcConfig = {
  issuer: 'https://idp.example.com',
  clientId: 'quoting',
  clientSecret: 'secret',
  scopes: 'openid email profile',
  appUrl: APP,
  redirectUri: `${APP}/api/auth/callback`,
  allowedEmails: [],
  allowedDomains: ['example.com'],
  allowAnyUser: false,
  insecure: false,
  providerName: null,
}
const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const ATTEMPT = { state: 'st', codeVerifier: 'v', nonce: 'n', returnTo: '/quotes/1' }
const ADA = {
  issuer: OIDC.issuer,
  subject: 'u1',
  email: 'ada@example.com',
  emailVerified: true,
  name: 'Ada',
}
const EXPIRES = new Date('2026-12-03T00:00:00Z')

/**
 * How the callback admits a sign-in: the configured key's workspace, unless a test says otherwise.
 */
let admission: Admission

/** A request as the proxy passes it on: with the client's address, which the login route counts. */
const send = (path: string, { headers, ...init }: RequestInit = {}) => {
  const app = new Hono()
  registerAuth(app, OIDC, admission)
  return app.request(`${APP}${path}`, {
    ...init,
    headers: { 'x-forwarded-for': '203.0.113.7', ...(headers as Record<string, string>) },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  admission = singleWorkspaceAdmission('tp_configured')
  mocks.recentLoginAttempts.mockResolvedValue(0)
  mocks.startSignIn.mockResolvedValue({
    url: new URL('https://idp.example.com/auth?x=1'),
    attempt: ATTEMPT,
  })
  mocks.takeLoginAttempt.mockResolvedValue(ATTEMPT)
  mocks.finishSignIn.mockResolvedValue({ identity: ADA, claims: {}, response: {} })
  mocks.resolveKeyWorkspace.mockResolvedValue({
    outcome: 'resolved',
    workspace: { id: WORKSPACE_ID },
    keyStart: 'tp_',
  })
  mocks.createSession.mockResolvedValue({ token: 'new-token', session: { expiresAt: EXPIRES } })
})

describe('safeReturnTo', () => {
  it.each(['/', '/quotes/1?tab=parts', '/import/abc#x'])('keeps a path of this app: %s', (path) => {
    expect(safeReturnTo(path)).toBe(path)
  })

  it.each([
    undefined,
    '',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    'quotes',
    '/a\nb',
    `/${'a'.repeat(2048)}`,
  ])('sends anything else home: %j', (value) => {
    expect(safeReturnTo(value)).toBe('/')
  })
})

/** Where a login the server would not start sent the browser: back to the app, with a reason. */
const sentBackTo = (response: Response) => {
  expect(response.status).toBe(302)
  return response.headers.get('location')
}

describe('GET /api/auth/login', () => {
  it('sends the browser to the provider, remembering the attempt', async () => {
    const response = await send('/api/auth/login?returnTo=%2Fquotes%2F1')

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://idp.example.com/auth?x=1')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mocks.startSignIn).toHaveBeenCalledWith(OIDC, '/quotes/1', { consent: false })
    expect(mocks.saveLoginAttempt).toHaveBeenCalledWith(ATTEMPT, '203.0.113.7')
    expect(response.headers.get('set-cookie')).toMatch(
      /^__Host-quoting_login=st;.*Max-Age=600.*HttpOnly.*Secure.*SameSite=Lax/,
    )
  })

  it('asks the provider for approval again when the app asks for an admin', async () => {
    await send('/api/auth/login?returnTo=%2F&consent=1')

    expect(mocks.startSignIn).toHaveBeenCalledWith(OIDC, '/', { consent: true })
  })

  it('never returns anywhere but this app', async () => {
    await send('/api/auth/login?returnTo=%2F%2Fevil.example')

    expect(mocks.startSignIn).toHaveBeenCalledWith(OIDC, '/', { consent: false })
  })

  it('sends a client that starts too many back to the app to say so', async () => {
    mocks.recentLoginAttempts.mockResolvedValue(60)

    expect(sentBackTo(await send('/api/auth/login'))).toBe('/?sign_in=busy')
    expect(mocks.startSignIn).not.toHaveBeenCalled()
  })

  it('sends the browser back to the app to say so while the provider is down', async () => {
    mocks.startSignIn.mockRejectedValue(new ProviderUnavailable())

    expect(sentBackTo(await send('/api/auth/login'))).toBe('/?sign_in=unavailable')
    expect(mocks.saveLoginAttempt).not.toHaveBeenCalled()
  })
})

describe('GET /api/auth/callback', () => {
  /** The callback, in the browser that started sign-in `st` unless `cookie` says otherwise. */
  const callback = (query = '?code=c&state=st', cookie = '__Host-quoting_login=st') =>
    send(`/api/auth/callback${query}`, { headers: { cookie } })

  const sessionCookieOf = (response: Response) =>
    response.headers.getSetCookie().find((line) => line.startsWith('__Host-quoting_session='))

  it('starts a session in the configured workspace and goes back where the sign-in began', async () => {
    const response = await callback()

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/quotes/1')
    expect(sessionCookieOf(response)).toMatch(/^__Host-quoting_session=new-token;/)
    // The sign-in is finished: its cookie goes.
    expect(response.headers.getSetCookie()).toContainEqual(
      expect.stringMatching(/^__Host-quoting_login=;.*Max-Age=0/),
    )
    expect(mocks.takeLoginAttempt).toHaveBeenCalledWith('st')
    expect(mocks.finishSignIn).toHaveBeenCalledWith(OIDC, '?code=c&state=st', ATTEMPT)
    expect(mocks.resolveKeyWorkspace).toHaveBeenCalledWith('tp_configured', { signIn: true })
    expect(mocks.createSession).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      issuer: OIDC.issuer,
      subject: 'u1',
      email: 'ada@example.com',
      name: 'Ada',
      role: 'admin',
    })
  })

  it('ends the session an earlier cookie held', async () => {
    await callback(undefined, '__Host-quoting_login=st; __Host-quoting_session=old-token')

    expect(mocks.deleteSession).toHaveBeenCalledWith('old-token')
  })

  const failure = async (response: Response) => {
    expect(response.status).toBe(302)
    expect(sessionCookieOf(response)).toBeUndefined()
    expect(mocks.createSession).not.toHaveBeenCalled()
    return response.headers.get('location')
  }

  it('reports a sign-in the person turned down', async () => {
    expect(await failure(await callback('?error=access_denied&state=st'))).toBe('/?sign_in=denied')
    // The attempt is spent all the same.
    expect(mocks.takeLoginAttempt).toHaveBeenCalledWith('st')
  })

  it('refuses a callback of an unknown, used or expired attempt', async () => {
    mocks.takeLoginAttempt.mockResolvedValue(null)

    expect(await failure(await callback())).toBe('/?sign_in=expired')
    expect(mocks.finishSignIn).not.toHaveBeenCalled()
  })

  it.each([
    ['carries no sign-in cookie', 'other=1'],
    ['carries another sign-in’s cookie', '__Host-quoting_login=someone-elses'],
  ])('refuses a callback in a browser that %s', async (_, cookie) => {
    // A callback URL carried to another browser must not sign that browser in.
    expect(await failure(await callback(undefined, cookie))).toBe('/?sign_in=expired')
    expect(mocks.finishSignIn).not.toHaveBeenCalled()
    // The attempt is spent, so its URL is no good to anybody.
    expect(mocks.takeLoginAttempt).toHaveBeenCalledWith('st')
  })

  it('refuses a callback with no state', async () => {
    expect(await failure(await callback('?code=c'))).toBe('/?sign_in=expired')
    expect(mocks.takeLoginAttempt).not.toHaveBeenCalled()
  })

  it('refuses a sign-in that does not check out', async () => {
    mocks.finishSignIn.mockRejectedValue(new SignInRefused())

    expect(await failure(await callback())).toBe('/?sign_in=refused')
  })

  it('reports the provider down', async () => {
    mocks.finishSignIn.mockRejectedValue(new ProviderUnavailable())

    expect(await failure(await callback())).toBe('/?sign_in=unavailable')
  })

  it('refuses somebody not on the allowlist', async () => {
    mocks.finishSignIn.mockResolvedValue({
      identity: { ...ADA, email: 'eve@elsewhere.example' },
      claims: {},
      response: {},
    })

    expect(await failure(await callback())).toBe('/?sign_in=not_allowed')
    expect(mocks.resolveKeyWorkspace).not.toHaveBeenCalled()
  })

  it('refuses an address the provider has not verified', async () => {
    mocks.finishSignIn.mockResolvedValue({
      identity: { ...ADA, emailVerified: false },
      claims: {},
      response: {},
    })

    expect(await failure(await callback())).toBe('/?sign_in=not_allowed')
  })

  it('reports the app misconfigured when Toolpath rejects the configured key', async () => {
    mocks.resolveKeyWorkspace.mockResolvedValue({ outcome: 'rejected', status: 'invalid' })

    expect(await failure(await callback())).toBe('/?sign_in=misconfigured')
  })

  it('reports the app set up wrong on a database of several workspaces, and logs the fix', async () => {
    mocks.resolveKeyWorkspace.mockRejectedValue(new SeveralWorkspaces())
    const logged = vi.spyOn(log, 'error').mockImplementation(() => {})

    expect(await failure(await callback())).toBe('/?sign_in=set_up_wrong')
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/more than one workspace/))
    logged.mockRestore()
  })

  it('reports sign-in unavailable while the configured key cannot be checked', async () => {
    mocks.resolveKeyWorkspace.mockResolvedValue({ outcome: 'unavailable' })

    expect(await failure(await callback())).toBe('/?sign_in=unavailable')
  })
})

describe('POST /api/auth/logout', () => {
  const logout = (headers: Record<string, string>) =>
    send('/api/auth/logout', {
      method: 'POST',
      headers: { cookie: '__Host-quoting_session=tok', ...headers },
    })

  it('ends the session and clears its cookie', async () => {
    const response = await logout({ 'sec-fetch-site': 'same-origin' })

    expect(response.status).toBe(204)
    expect(mocks.deleteSession).toHaveBeenCalledWith('tok')
    expect(response.headers.get('set-cookie')).toMatch(/^__Host-quoting_session=;.*Max-Age=0/)
  })

  it('lets no other site sign anybody out', async () => {
    const response = await logout({
      'sec-fetch-site': 'cross-site',
      origin: 'https://evil.example',
    })

    expect(response.status).toBe(403)
    expect(mocks.deleteSession).not.toHaveBeenCalled()
  })
})
