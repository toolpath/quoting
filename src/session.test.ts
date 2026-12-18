import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  appFetch,
  loadSession,
  loginHref,
  onSessionEnded,
  resetSessionProbe,
  sendRequestsWith,
  sessionFetch,
  signInFailureOf,
  signOutOfSession,
  startSessionProbe,
  UNAVAILABLE,
} from './session'

const WORKSPACE = {
  id: 'workspace-1',
  keyStart: 'tp_a1b2c3d',
  createdAt: '2026-01-01T00:00:00.000Z',
}

afterEach(() => {
  vi.restoreAllMocks()
  resetSessionProbe()
  sendRequestsWith(sessionFetch)
})

const respondWith = (status: number, body: unknown) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  )

describe('loadSession', () => {
  it('reports an anonymous visit, which is what shows the sign-in form', async () => {
    respondWith(200, { mode: 'multi-tenant' })

    expect(await loadSession()).toEqual({ outcome: 'anonymous' })
  })

  it('signs in against the server-configured key with no form at all', async () => {
    respondWith(200, { mode: 'single-tenant', workspace: WORKSPACE, auth: { kind: 'none' } })

    expect(await loadSession()).toEqual({
      outcome: 'signed-in',
      workspace: WORKSPACE,
      auth: { kind: 'none' },
      user: null,
      mode: 'single-tenant',
    })
  })

  it('keeps a rejected configured key apart from a rejected typed one', async () => {
    respondWith(500, { error: 'configured_key_rejected', message: 'Set a working key.' })

    expect(await loadSession()).toEqual({ outcome: 'misconfigured', message: 'Set a working key.' })
  })

  it('reports a database of several organizations as misconfigured, with the fix', async () => {
    respondWith(500, { error: 'several_workspaces', message: 'Point it at a database of its own.' })

    expect(await loadSession()).toEqual({
      outcome: 'misconfigured',
      message: 'Point it at a database of its own.',
    })
  })

  it('reports an app opened at an address it does not serve, which no sign-in would fix', async () => {
    respondWith(403, { error: 'wrong_address', message: 'Open the app at its own address.' })

    expect(await loadSession()).toEqual({
      outcome: 'wrong-address',
      message: 'Open the app at its own address.',
    })
  })

  it('reports a 503 as Toolpath unavailable rather than misconfigured', async () => {
    respondWith(503, { error: 'verification_unavailable', message: 'Try again.' })

    expect(await loadSession()).toEqual({
      outcome: 'unavailable',
      cause: 'toolpath',
      message: 'Try again.',
    })
  })

  it('reports a fault of the app’s own server or database as the server unavailable', async () => {
    respondWith(500, { error: 'server_error', message: 'Something went wrong at our end.' })

    expect(await loadSession()).toEqual({
      outcome: 'unavailable',
      cause: 'server',
      message: 'Something went wrong at our end.',
    })
  })

  it('reports an answer that is no JSON, a proxy’s, as the server unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Bad gateway', { status: 502 }))

    expect(await loadSession()).toMatchObject({ outcome: 'unavailable', cause: 'server' })
  })

  it('reports no answer at all as the server unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    expect(await loadSession()).toEqual({
      outcome: 'unavailable',
      cause: 'server',
      message: UNAVAILABLE,
    })
  })
})

describe('loadSession, signing in through the shop’s provider', () => {
  const OIDC = {
    kind: 'oidc',
    loginUrl: '/api/auth/login',
    logoutUrl: '/api/auth/logout',
    providerName: 'Toolpath',
  }

  it('says where to sign in while nobody has, and with whom', async () => {
    respondWith(401, {
      error: 'unauthorized',
      message: 'Sign in to continue.',
      loginUrl: '/api/auth/login',
      providerName: 'Toolpath',
    })

    expect(await loadSession()).toEqual({
      outcome: 'sign-in-required',
      loginUrl: '/api/auth/login',
      providerName: 'Toolpath',
    })
  })

  it('names no provider when the server names none', async () => {
    respondWith(401, { error: 'unauthorized', loginUrl: '/api/auth/login', providerName: null })

    expect(await loadSession()).toMatchObject({ providerName: null })
  })

  it('opens the workspace for a signed-in browser, saying who and how to sign out', async () => {
    respondWith(200, {
      mode: 'single-tenant',
      workspace: WORKSPACE,
      auth: OIDC,
      user: { email: 'dana@acme.test', name: 'Dana' },
    })

    expect(await loadSession()).toEqual({
      outcome: 'signed-in',
      workspace: WORKSPACE,
      mode: 'single-tenant',
      auth: OIDC,
      user: { email: 'dana@acme.test', name: 'Dana' },
    })
  })

  it('reads an answer with no auth, from a server before it, as no sign-in', async () => {
    respondWith(200, { mode: 'single-tenant', workspace: WORKSPACE })

    expect(await loadSession()).toMatchObject({ auth: { kind: 'none' }, user: null })
  })
})

describe('loginHref', () => {
  it('carries where to come back to', () => {
    expect(loginHref('/api/auth/login', '/quotes/1?tab=parts')).toBe(
      '/api/auth/login?returnTo=%2Fquotes%2F1%3Ftab%3Dparts',
    )
  })

  it('asks the provider for approval again when told to', () => {
    expect(loginHref('/api/auth/login', '/', { consent: true })).toBe(
      '/api/auth/login?returnTo=%2F&consent=1',
    )
  })
})

describe('signInFailureOf', () => {
  it('is null for an address a sign-in did not send the browser back to', () => {
    expect(signInFailureOf('')).toBeNull()
    expect(signInFailureOf('?tab=parts')).toBeNull()
  })

  it.each(['denied', 'expired', 'refused', 'not_allowed', 'unavailable', 'busy'])(
    'says why for %s',
    (reason) => {
      expect(signInFailureOf(`?sign_in=${reason}`)).toEqual({
        message: expect.stringMatching(/\w/),
        canRetry: true,
        askConsent: false,
      })
    },
  )

  it('tells a person not let in apart from one who cancelled', () => {
    expect(signInFailureOf('?sign_in=not_allowed')?.message).toMatch(/may not use this app/)
    expect(signInFailureOf('?sign_in=denied')?.message).toMatch(/cancelled/)
  })

  it('offers no retry when the app itself is set up wrong', () => {
    expect(signInFailureOf('?sign_in=misconfigured')).toEqual({
      message: expect.stringMatching(/TOOLPATH_API_KEY/),
      canRetry: false,
      askConsent: false,
    })
  })

  it('offers no retry, pointing at the logs, when the app is set up wrong another way', () => {
    expect(signInFailureOf('?sign_in=set_up_wrong')).toEqual({
      message: expect.stringMatching(/set up wrong.*logs/),
      canRetry: false,
      askConsent: false,
    })
  })

  it('asks for an admin’s approval where the team has not set quoting up', () => {
    expect(signInFailureOf('?sign_in=admin_needed')).toEqual({
      message: 'An admin of your team needs to sign in to set up Quoting.',
      canRetry: true,
      askConsent: true,
    })
  })

  it('still reads an unknown reason as a failed sign-in', () => {
    expect(signInFailureOf('?sign_in=something_new')?.message).toMatch(/did not finish/)
  })
})

describe('signOutOfSession', () => {
  it('posts to the logout address', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }))

    expect(await signOutOfSession('/api/auth/logout')).toBe(true)
    expect(fetchSpy).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' })
  })

  it('is false when the server refused, or could not be reached', async () => {
    respondWith(403, { error: 'forbidden' })
    expect(await signOutOfSession('/api/auth/logout')).toBe(false)

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'))
    expect(await signOutOfSession('/api/auth/logout')).toBe(false)
  })
})

describe('startSessionProbe', () => {
  it('asks once however many callers want the answer', async () => {
    const fetchSpy = respondWith(200, { mode: 'multi-tenant' })

    // `main.tsx` starts it before React mounts; the app asks for it again once mounted.
    const [first, second] = await Promise.all([startSessionProbe(), startSessionProbe()])

    expect(first).toEqual({ outcome: 'anonymous' })
    expect(second).toEqual(first)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('asks again after a reset, which is what makes the retry button work', async () => {
    const fetchSpy = respondWith(503, { message: 'Try again.' })
    await startSessionProbe()

    resetSessionProbe()
    await startSessionProbe()

    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})

describe('a data request', () => {
  it('goes through what the app was started with, where it was started with a key sign-in', async () => {
    const send = vi.fn(async () => new Response(null, { status: 204 }))
    sendRequestsWith(send)

    expect((await appFetch('/api/quotes', { method: 'POST' })).status).toBe(204)
    expect(send).toHaveBeenCalledWith('/api/quotes', { method: 'POST' })
  })
})

describe('a data request, signed in with a session cookie', () => {
  let stopListening = () => {}

  afterEach(() => {
    stopListening()
  })

  const listen = () => {
    const ended = vi.fn()
    stopListening = onSessionEnded(ended)
    return ended
  }

  it('says the session ended on a 401 unauthorized', async () => {
    const ended = listen()
    respondWith(401, { error: 'unauthorized', message: 'Sign in to see your quotes.' })

    expect((await appFetch('/api/quotes')).status).toBe(401)
    expect(ended).toHaveBeenCalledOnce()
  })

  it.each([
    ['a refusal that is not about signing in', 403, { error: 'forbidden' }],
    ['an outage', 503, { error: 'verification_unavailable' }],
    ['a 401 about a key', 401, { error: 'invalid_api_key' }],
  ])('ends nothing on %s', async (_, status, body) => {
    const ended = listen()
    respondWith(status, body)

    await appFetch('/api/quotes')

    expect(ended).not.toHaveBeenCalled()
  })
})
