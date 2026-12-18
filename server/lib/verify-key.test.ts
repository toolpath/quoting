import { afterEach, describe, expect, it, vi } from 'vitest'
import { engineFetch, TOOLPATH_API_URL } from './engine'
import { engineBudget } from './engine-budget'
import { KEY_VALIDATION_TIMEOUT_MS, verifyApiKey } from './verify-key'

const KEY = `tp_${'a'.repeat(64)}`

const IDENTITY = {
  orgId: '3f2b8c1e-6d4a-4f9b-9c2e-7a1d5e8b0c4f',
  keyId: '9a7e4d2c-1b3f-4e8a-b6c5-0d9f2e7a4b1c',
  keyPrefix: 'tp_aaaaaaaa',
}

const respondWith = (status: number, body: unknown) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  )

afterEach(() => {
  vi.restoreAllMocks()
  engineBudget.clear()
})

describe('verifyApiKey', () => {
  it('reports an active key from a 200', async () => {
    const fetchSpy = respondWith(200, { valid: true, status: 'active' })

    expect(await verifyApiKey(KEY)).toEqual({ valid: true, status: 'active' })
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/v1\/keys\/validate$/)
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${KEY}` })
  })

  it('reads the status out of a 401 rather than treating it as a failure', async () => {
    respondWith(401, { valid: false, status: 'revoked' })

    expect(await verifyApiKey(KEY)).toEqual({ valid: false, status: 'revoked' })
  })

  it('rejects a malformed key without a round trip', async () => {
    const fetchSpy = respondWith(200, { valid: true, status: 'active' })

    expect(await verifyApiKey('not-a-key')).toEqual({ valid: false, status: 'invalid' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('throws on an unexpected status, so an outage is not reported as a bad key', async () => {
    respondWith(503, { title: 'Authorization service unavailable' })

    await expect(verifyApiKey(KEY)).rejects.toThrow('503')
  })

  it('throws on a body it does not recognize', async () => {
    respondWith(200, { valid: true, status: 'probably-fine' })

    await expect(verifyApiKey(KEY)).rejects.toThrow('unrecognized body')
  })

  it('reports who a valid key is: its organization, its id and its prefix', async () => {
    respondWith(200, { valid: true, status: 'active', ...IDENTITY })

    expect(await verifyApiKey(KEY)).toEqual({ valid: true, status: 'active', ...IDENTITY })
  })

  it('reports no identity for a key that does not work, whatever the body says', async () => {
    respondWith(401, { valid: false, status: 'revoked', ...IDENTITY })

    const verification = await verifyApiKey(KEY)

    expect(verification).toEqual({ valid: false, status: 'revoked' })
    expect(verification).not.toHaveProperty('orgId')
    expect(verification).not.toHaveProperty('keyId')
  })

  it('shares one call among verifications of a key made at once, and keeps none after', async () => {
    let answer: (response: Response) => void = () => {}
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
    )

    const first = verifyApiKey(KEY)
    const second = verifyApiKey(KEY)
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    answer(
      new Response(JSON.stringify({ valid: true, status: 'active', ...IDENTITY }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    expect(await first).toEqual(await second)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // Settled, it is forgotten: the next verification asks Toolpath again.
    respondWith(401, { valid: false, status: 'revoked' })
    expect(await verifyApiKey(KEY)).toEqual({ valid: false, status: 'revoked' })
  })

  it('does not share a call between two keys', async () => {
    const fetchSpy = respondWith(200, { valid: true, status: 'active', ...IDENTITY })

    await Promise.all([verifyApiKey(KEY), verifyApiKey(`tp_${'b'.repeat(64)}`)])

    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})

describe('verifyApiKey and an answer that does not hold together', () => {
  it.each([
    ['a 401 whose body is not JSON', 401, 'Unauthorized'],
    ['a 401 saying the key is valid', 401, { valid: true, status: 'active' }],
    ['a 401 saying an invalid key is active', 401, { valid: false, status: 'active' }],
    ['a 200 saying a valid key is revoked', 200, { valid: true, status: 'revoked' }],
    ['a 200 saying the key is not valid', 200, { valid: false, status: 'revoked' }],
    ['a 401 with an unknown status', 401, { valid: false, status: 'gone' }],
  ])('throws on %s: unavailable, never a usable or rejected key', async (_, status, body) => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(typeof body === 'string' ? body : JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
    )

    await expect(verifyApiKey(KEY)).rejects.toThrow(/with an unrecognized body/)
  })
})

describe('verifyApiKey and the key’s request budget', () => {
  it('takes nothing from the budget, which other requests to Toolpath do', async () => {
    const take = vi.spyOn(engineBudget, 'take')
    respondWith(200, { valid: true, status: 'active', ...IDENTITY })

    await verifyApiKey(KEY)
    expect(take).not.toHaveBeenCalled()

    await engineFetch(`${TOOLPATH_API_URL}/v1/parts`, {}, KEY)
    expect(take).toHaveBeenCalledOnce()
  })

  it('is not held up by a budget spent, nor by a key Toolpath paused', async () => {
    vi.spyOn(engineBudget, 'take').mockReturnValue(new Promise(() => {}))
    engineBudget.pause(KEY, 60)
    respondWith(200, { valid: true, status: 'active', ...IDENTITY })

    expect(await verifyApiKey(KEY)).toMatchObject({ valid: true })
  })

  it('does not pause the key when its validation is answered 429', async () => {
    const pause = vi.spyOn(engineBudget, 'pause')
    respondWith(429, { title: 'Too many requests' })

    await expect(verifyApiKey(KEY)).rejects.toThrow('429')
    expect(pause).not.toHaveBeenCalled()
  })
})

describe('verifyApiKey taking too long', () => {
  it('gives up after its own short timeout, as a failure, never as a rejected key', async () => {
    // The validation's own timeout, run out by hand; every other timeout as it is.
    const timeout = new AbortController()
    const timeoutOf = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
      ms === KEY_VALIDATION_TIMEOUT_MS ? timeout.signal : timeoutOf(ms),
    )
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as DOMException))
        }),
    )

    const verifying = verifyApiKey(KEY)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    timeout.abort(new DOMException('The operation timed out.', 'TimeoutError'))

    await expect(verifying).rejects.toThrow(/The request failed/)
    expect(KEY_VALIDATION_TIMEOUT_MS).toBeLessThanOrEqual(5000)
  })
})

describe('which requests skip the key’s budget, with a trailing slash in TOOLPATH_API_URL', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  /** The Engine boundary afresh, reading the URL as configured. */
  const engineAt = async (url: string) => {
    vi.stubEnv('TOOLPATH_API_URL', url)
    vi.resetModules()
    const engine = await import('./engine')
    const { engineBudget: budget } = await import('./engine-budget')
    return { ...engine, take: vi.spyOn(budget, 'take') }
  }

  it('lets the key’s validation through unpaced, however its URL is written', async () => {
    const { engineClient, engineFetch, take } = await engineAt('http://localhost:4000/')
    respondWith(200, { valid: true, status: 'active', ...IDENTITY })

    await engineClient(KEY).keys.validateKey()
    await engineFetch('http://localhost:4000/v1/keys/validate', {}, KEY)
    await engineFetch('http://localhost:4000//v1/keys/validate', {}, KEY)

    expect(take).not.toHaveBeenCalled()
  })

  it.each([
    '/v1/parts',
    '/v1/keys/validatex',
    '/v1/keys/validate/more',
    '/v2/keys/validate',
    '/v1/keys/validate/../../v1/parts',
    '/v1/keys/validate%2F..%2Fparts',
  ])('paces every other Engine path: %s', async (path) => {
    const { engineFetch, take } = await engineAt('http://localhost:4000/')
    respondWith(200, {})

    await engineFetch(`http://localhost:4000${path}`, {}, KEY)

    expect(take).toHaveBeenCalledOnce()
  })
})
