import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ findSession: vi.fn(), deleteSession: vi.fn() }))
vi.mock('./session-store', () => ({
  findSession: mocks.findSession,
  deleteSession: mocks.deleteSession,
}))

const { sessionAuthenticator } = await import('./session-authenticator')

const SESSION = {
  id: 'session-1',
  workspaceId: 'workspace-1',
  issuer: 'https://accounts.example.com',
  subject: 'sub-1',
  email: 'ana@shop.example',
  name: null,
  role: null,
}

/** Who may sign in, as the app is set up with: anybody, unless a test narrows it. */
const ANYBODY = { allowedEmails: [], allowedDomains: [], allowAnyUser: true }

/** What the authenticator makes of a request to an app served at `appUrl`. */
const principalOf = async (
  appUrl: string,
  { method = 'GET', headers = {} }: { method?: string; headers?: Record<string, string> } = {},
  who: Omit<Parameters<typeof sessionAuthenticator>[0], 'appUrl'> = ANYBODY,
) => {
  const authenticator = sessionAuthenticator({ appUrl, ...who })
  const app = new Hono()
  app.all('*', async (c) => c.json({ principal: await authenticator.authenticate(c) }))
  const response = await app.request(`${appUrl}/api/quotes`, { method, headers })
  return ((await response.json()) as { principal: unknown }).principal
}

const HTTPS = 'https://quotes.example.com'
const COOKIE = { cookie: '__Host-quoting_session=tok' }

beforeEach(() => {
  mocks.findSession.mockReset()
  mocks.deleteSession.mockReset()
  mocks.findSession.mockResolvedValue(SESSION)
})

describe('sessionAuthenticator', () => {
  it('signs a request in by its session cookie', async () => {
    expect(await principalOf(HTTPS, { headers: COOKIE })).toEqual({
      kind: 'session',
      session: SESSION,
    })
    expect(mocks.findSession).toHaveBeenCalledWith('tok', { touch: true })
  })

  it('looks the session up without counting it as a use when the caller says so', async () => {
    const authenticator = sessionAuthenticator({ appUrl: HTTPS, ...ANYBODY })
    const app = new Hono()
    app.get('*', async (c) => c.json(await authenticator.authenticate(c, { touch: false })))

    await app.request(`${HTTPS}/api/quotes/events`, { headers: COOKIE })

    expect(mocks.findSession).toHaveBeenCalledWith('tok', { touch: false })
  })

  it('says nothing about a request with no cookie, asking nobody', async () => {
    expect(await principalOf(HTTPS)).toBeNull()
    expect(mocks.findSession).not.toHaveBeenCalled()
  })

  it('says nothing for a token that opens no live session', async () => {
    mocks.findSession.mockResolvedValue(null)

    expect(await principalOf(HTTPS, { headers: COOKIE })).toBeNull()
  })

  describe('a session whose person may no longer sign in', () => {
    const only = (allowedEmails: Array<string>, allowedDomains: Array<string> = []) => ({
      allowedEmails,
      allowedDomains,
      allowAnyUser: false,
    })

    it('keeps one still on the allowlist, by address or by domain', async () => {
      expect(
        await principalOf(HTTPS, { headers: COOKIE }, only(['ana@shop.example'])),
      ).not.toBeNull()
      expect(
        await principalOf(HTTPS, { headers: COOKIE }, only([], ['shop.example'])),
      ).not.toBeNull()
    })

    it('ends one the allowlist has since dropped, and signs nobody in by it', async () => {
      expect(await principalOf(HTTPS, { headers: COOKIE }, only(['bo@shop.example']))).toBeNull()
      expect(mocks.deleteSession).toHaveBeenCalledWith('tok')
    })

    it('ends one with no address once only an allowlist admits', async () => {
      mocks.findSession.mockResolvedValue({ ...SESSION, email: null })

      expect(await principalOf(HTTPS, { headers: COOKIE }, only(['ana@shop.example']))).toBeNull()
      expect(mocks.deleteSession).toHaveBeenCalledWith('tok')
    })

    it('keeps every session where the provider itself limits who signs in', async () => {
      mocks.findSession.mockResolvedValue({ ...SESSION, email: null })

      expect(await principalOf(HTTPS, { headers: COOKIE }, ANYBODY)).not.toBeNull()
      expect(mocks.deleteSession).not.toHaveBeenCalled()
    })
  })

  it('reads only the __Host- cookie over https', async () => {
    expect(await principalOf(HTTPS, { headers: { cookie: 'quoting_session=tok' } })).toBeNull()
  })

  it('reads the plain cookie where the app is served over http', async () => {
    expect(
      await principalOf('http://localhost:5173', { headers: { cookie: 'quoting_session=tok' } }),
    ).toEqual({ kind: 'session', session: SESSION })
  })

  describe('a request that changes something', () => {
    it.each([
      ['the browser says it came from the app', { 'sec-fetch-site': 'same-origin' }],
      ['its Origin is the app’s', { origin: HTTPS }],
    ])('counts its cookie where %s', async (_, headers) => {
      expect(
        await principalOf(HTTPS, { method: 'POST', headers: { ...COOKIE, ...headers } }),
      ).toEqual({ kind: 'session', session: SESSION })
    })

    it.each([
      [
        'another site started it',
        { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
      ],
      [
        'a sibling site started it',
        { 'sec-fetch-site': 'same-site', origin: 'https://x.example.com' },
      ],
      ['nothing says where it came from', {}],
    ])('ignores its cookie where %s', async (_, headers) => {
      expect(
        await principalOf(HTTPS, { method: 'DELETE', headers: { ...COOKIE, ...headers } }),
      ).toBeNull()
      expect(mocks.findSession).not.toHaveBeenCalled()
    })
  })
})
