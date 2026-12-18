import { Hono, type Context } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { apiKeyAuthenticator, bearerOf, firstOf, operatorAuthenticator } from './authenticators'
import type { Authenticator, Principal } from './types'

const requestWith = (authorization?: string): Context =>
  ({ req: { header: () => authorization } }) as unknown as Context

describe('bearerOf', () => {
  it('reads the token of a Bearer header, trimmed', () => {
    expect(bearerOf(requestWith('Bearer  tp_live '))).toBe('tp_live')
  })

  it.each([undefined, '', 'Basic abc', 'Bearer', 'Bearer   ', 'bearer tp_live'])(
    'is null for %j',
    (header) => {
      expect(bearerOf(requestWith(header))).toBeNull()
    },
  )
})

describe('apiKeyAuthenticator', () => {
  it('says a request with a key is that key’s', async () => {
    expect(await apiKeyAuthenticator.authenticate(requestWith('Bearer tp_live'))).toEqual({
      kind: 'bearer',
      apiKey: 'tp_live',
    })
  })

  it('says nothing about a request with no key', async () => {
    expect(await apiKeyAuthenticator.authenticate(requestWith())).toBeNull()
  })
})

describe('operatorAuthenticator', () => {
  const APP_URL = 'http://localhost:3000'

  /** What the authenticator makes of a request to `url`, for an app at `appUrl`. */
  const principalOf = async (
    appUrl: string | null,
    url: string,
    { method = 'GET', headers = {} }: { method?: string; headers?: Record<string, string> } = {},
  ) => {
    const authenticator = operatorAuthenticator(appUrl)
    const app = new Hono()
    app.all('*', async (c) => c.json({ principal: await authenticator.authenticate(c) }))
    const response = await app.request(url, { method, headers })
    return ((await response.json()) as { principal: unknown }).principal
  }

  const OPERATOR = { kind: 'operator' }

  it('takes a request to the app’s own address as the operator’s, whatever key it sends', async () => {
    expect(
      await principalOf(APP_URL, `${APP_URL}/api/quotes`, {
        headers: { authorization: 'Bearer tp_other' },
      }),
    ).toEqual(OPERATOR)
  })

  it.each([
    ['APP_URL’s host', 'https://quotes.example.com', 'https://quotes.example.com/api/quotes'],
    ['localhost on another port', APP_URL, 'http://localhost:5173/api/quotes'],
    ['127.0.0.1', APP_URL, 'http://127.0.0.1:3000/api/quotes'],
    ['[::1]', APP_URL, 'http://[::1]:3000/api/quotes'],
    ['localhost with no APP_URL', null, 'http://localhost:3000/api/quotes'],
  ])('lets in a request to %s', async (_, appUrl, url) => {
    expect(await principalOf(appUrl, url)).toEqual(OPERATOR)
  })

  // A page on another site whose name the attacker points at this machine (DNS rebinding) reaches
  // the app under that name.
  it.each([
    ['another name', APP_URL, 'http://attacker.example:3000/api/quotes'],
    ['another name with no APP_URL', null, 'http://attacker.example:3000/api/quotes'],
    [
      'a name that only starts like localhost',
      null,
      'http://localhost.attacker.example/api/quotes',
    ],
  ])('lets in no request to %s', async (_, appUrl, url) => {
    expect(await principalOf(appUrl, url)).toBeNull()
  })

  it.each([
    ['Sec-Fetch-Site same-origin', { 'sec-fetch-site': 'same-origin' }],
    ['an Origin equal to APP_URL’s', { origin: APP_URL }],
  ])('lets in a change from the app’s own pages (%s)', async (_, headers) => {
    expect(
      await principalOf(APP_URL, `${APP_URL}/api/quotes`, { method: 'POST', headers }),
    ).toEqual(OPERATOR)
  })

  it('lets in a change whose Origin is the address it was sent to, with no APP_URL', async () => {
    expect(
      await principalOf(null, 'http://127.0.0.1:3000/api/quotes', {
        method: 'POST',
        headers: { origin: 'http://127.0.0.1:3000' },
      }),
    ).toEqual(OPERATOR)
  })

  // A page on another site can send a form or a fetch to localhost (cross-site request forgery).
  it.each([
    ['another site’s Origin', { origin: 'https://attacker.example' }],
    ['another localhost port', { origin: 'http://localhost:5173' }],
    ['Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site', origin: 'null' }],
    ['no sign of where it came from', {}],
  ])('lets in no change from %s', async (_, headers) => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(await principalOf(APP_URL, `${APP_URL}/api/quotes`, { method, headers })).toBeNull()
    }
  })

  it('lets in a read whatever page asked for it, for the browser keeps the answer from it', async () => {
    expect(
      await principalOf(APP_URL, `${APP_URL}/api/quotes`, {
        headers: { origin: 'https://attacker.example' },
      }),
    ).toEqual(OPERATOR)
  })
})

describe('firstOf', () => {
  const saying = (principal: Principal | null): Authenticator => ({
    authenticate: vi.fn(async () => principal),
  })

  it('takes the first authenticator that recognizes the request, asking no further', async () => {
    const later = saying({ kind: 'operator' })

    expect(
      await firstOf(saying(null), saying({ kind: 'bearer', apiKey: 'k' }), later).authenticate(
        requestWith(),
      ),
    ).toEqual({ kind: 'bearer', apiKey: 'k' })
    expect(later.authenticate).not.toHaveBeenCalled()
  })

  it('asks each authenticator with the same lookup, so a keepalive counts as no use', async () => {
    const session = saying(null)

    await firstOf(saying(null), session).authenticate(requestWith(), { touch: false })

    expect(session.authenticate).toHaveBeenCalledWith(expect.anything(), { touch: false })
  })

  it('says nothing when none recognizes it', async () => {
    expect(await firstOf(saying(null), saying(null)).authenticate(requestWith())).toBeNull()
  })
})
