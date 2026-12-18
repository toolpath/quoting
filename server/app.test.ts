import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Workspace } from './data/entities/workspace'
import type { KeyWorkspace } from './lib/workspaces'
import type { Session } from './auth/session-store'
import { log } from './log'
import type * as OidcModule from './auth/oidc'

const mocks = vi.hoisted(() => ({ checkProvider: vi.fn() }))
vi.mock('./auth/oidc', async (importOriginal) => ({
  ...(await importOriginal<typeof OidcModule>()),
  checkProvider: mocks.checkProvider,
}))

// A spy on `log` left in place would swallow the lines a later test's logger should get.
afterEach(() => {
  vi.restoreAllMocks()
})

const { createQuotingServer } = await import('./app')
const { noSignIn, oidcSignIn } = await import('./auth/setup')
const { singleWorkspace } = await import('./auth/single-workspace')
const { SeveralWorkspaces } = await import('./lib/only-workspace')
const { manyWorkspacesAccess } = await import('./auth/workspace-access-test-support')
const { stripePayments } = await import('./lib/payment-setup')
const { fakePayouts } = await import('./lib/payouts-test-support')

const STRIPE_KEYS = { secretKey: 'sk_test', publishableKey: 'pk_test' }

const WORKSPACE = {
  id: '00000000-0000-4000-8000-000000000001',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
} as Workspace

const KEY_START = 'tp_a1b2c3d'

const RESOLVED: KeyWorkspace = {
  outcome: 'resolved',
  workspace: WORKSPACE,
  keyStart: KEY_START,
  toolpathOrgId: null,
}

const GOOGLE = {
  appUrl: 'https://quotes.example.com',
  issuer: 'https://accounts.google.com',
  clientId: 'quoting',
  clientSecret: 'secret',
  allowedDomains: ['example.com'],
  providerName: 'Google',
}

/** One organization, people signing in through Google: what most tests need of sign-in. */
const AUTH = { access: singleWorkspace('tp_configured'), signIn: oidcSignIn(GOOGLE) }

/** An app whose external dependencies — Toolpath, Postgres, and the environment — are stubs. */
const appWith = (
  resolve: (apiKey: string) => Promise<KeyWorkspace>,
  {
    configuredApiKey = 'tp_configured',
    oidc = false,
    session = null,
  }: {
    configuredApiKey?: string
    oidc?: boolean
    session?: Session | null
  } = {},
) => {
  const resolveWorkspace = vi.fn(resolve)
  const auth = {
    access: singleWorkspace(configuredApiKey),
    signIn: oidc ? oidcSignIn(GOOGLE) : noSignIn(),
  }
  return {
    app: createQuotingServer({ auth }, { resolveWorkspace, sessionOf: async () => session }),
    resolveWorkspace,
  }
}

const postSession = (app: ReturnType<typeof createQuotingServer>, body: unknown) =>
  app.request('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('the filesystem store', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  // config.ts reads the environment once at import, so the app is imported again without the secret.
  const createServerWithSecret = async (secret: string | undefined) => {
    vi.resetModules()
    vi.stubEnv('STORAGE_DRIVER', undefined)
    vi.stubEnv('ARTIFACT_URL_SECRET', secret)
    const app = await import('./app')
    const setup = await import('./auth/setup')
    const access = await import('./auth/single-workspace')
    const auth = { access: access.singleWorkspace('tp_configured'), signIn: setup.noSignIn() }
    return app.createQuotingServer({ auth })
  }

  it('refuses to start without ARTIFACT_URL_SECRET, which signs the links to stored files', async () => {
    await expect(createServerWithSecret(undefined)).rejects.toThrow('ARTIFACT_URL_SECRET')
  })

  it('starts with it', async () => {
    const response = await (
      await createServerWithSecret('a-long-random-value')
    ).request('/api/health')

    expect(response.status).toBe(200)
  })
})

describe('quoting-ui Hono API', () => {
  it('answers the health check', async () => {
    const response = await createQuotingServer({ auth: AUTH }).request('/api/health')

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('ok')
  })

  it('returns JSON for unknown API routes', async () => {
    const response = await createQuotingServer({ auth: AUTH }).request('/api/nope')

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({
      error: 'not_found',
      message: 'Route not found.',
    })
  })

  it.each(['stock', 'inputs'])(
    'has no write of a part’s %s of its own: the inputs are applied with the plan',
    async (input) => {
      const response = await createQuotingServer({ auth: AUTH }).request(
        `/api/parts/00000000-0000-4000-8000-000000000002/${input}`,
        { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}' },
      )
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ error: 'not_found' })
    },
  )
})

describe('GET /api/session', () => {
  it('returns the configured workspace when TOOLPATH_API_KEY is set', async () => {
    const { app, resolveWorkspace } = appWith(async () => RESOLVED, {
      configuredApiKey: 'tp_configured',
    })

    const response = await app.request('/api/session')

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      mode: 'single-tenant',
      workspace: { id: WORKSPACE.id, keyStart: KEY_START },
    })
    // A configured key is resolved exactly as a pasted one would be.
    expect(resolveWorkspace).toHaveBeenCalledWith('tp_configured')
  })

  it('reports a rejected configured key as the server misconfiguration it is', async () => {
    const { app } = appWith(async () => ({ outcome: 'rejected', status: 'revoked' }), {
      configuredApiKey: 'tp_dead',
    })
    vi.spyOn(log, 'error').mockImplementation(() => {})

    const response = await app.request('/api/session')

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({
      error: 'configured_key_rejected',
      status: 'revoked',
    })
  })

  it('reports a database of several workspaces as the misconfiguration it is, with the fix', async () => {
    const { app } = appWith(async () => {
      throw new SeveralWorkspaces()
    })
    const logged = vi.spyOn(log, 'error').mockImplementation(() => {})

    const response = await app.request('/api/session')

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      error: 'several_workspaces',
      message: expect.stringMatching(/more than one workspace.*DATABASE_NAME/),
    })
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/more than one workspace/))
  })

  it('does not take any other failure to open the workspace for that one', async () => {
    const { app } = appWith(async () => {
      throw new Error('connection reset')
    })
    vi.spyOn(log, 'error').mockImplementation(() => {})

    const response = await app.request('/api/session')

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ error: 'server_error' })
  })

  it('answers 503 when Toolpath cannot check the configured key', async () => {
    const { app } = appWith(async () => ({ outcome: 'unavailable' }), {
      configuredApiKey: 'tp_configured',
    })

    const response = await app.request('/api/session')

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: 'verification_unavailable' })
  })
})

describe('GET /api/session, signed in through OIDC', () => {
  const SESSION = {
    id: 'session-1',
    workspaceId: WORKSPACE.id,
    email: 'ada@example.com',
    name: 'Ada',
  } as Session

  it('says where to sign in, with whom, and nothing about the workspace, without a session', async () => {
    const { app, resolveWorkspace } = appWith(async () => RESOLVED, {
      configuredApiKey: 'tp_configured',
      oidc: true,
    })

    const response = await app.request('/api/session')

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({
      error: 'unauthorized',
      message: 'Sign in to continue.',
      loginUrl: '/api/auth/login',
      providerName: 'Google',
    })
    expect(resolveWorkspace).not.toHaveBeenCalled()
  })

  it('returns the configured workspace and who signed in, with where to sign out', async () => {
    const { app } = appWith(async () => RESOLVED, {
      configuredApiKey: 'tp_configured',
      oidc: true,
      session: SESSION,
    })

    const response = await app.request('/api/session')

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      mode: 'single-tenant',
      workspace: { id: WORKSPACE.id },
      auth: {
        kind: 'oidc',
        loginUrl: '/api/auth/login',
        logoutUrl: '/api/auth/logout',
        providerName: 'Google',
      },
      user: { email: 'ada@example.com', name: 'Ada' },
    })
  })

  it('asks a session of another workspace to sign in again', async () => {
    const { app } = appWith(async () => RESOLVED, {
      configuredApiKey: 'tp_configured',
      oidc: true,
      session: { ...SESSION, workspaceId: '00000000-0000-4000-8000-000000000099' },
    })

    expect((await app.request('/api/session')).status).toBe(401)
  })

  it('says nobody signs in with QUOTING_OPEN_ACCESS', async () => {
    const { app } = appWith(async () => RESOLVED, { configuredApiKey: 'tp_configured' })

    const body = await (await app.request('/api/session')).json()

    expect(body).toMatchObject({ mode: 'single-tenant', auth: { kind: 'none' } })
    expect(body).not.toHaveProperty('user')
  })

  it('says to open the app at its own address when it is reached at another, with no sign-in', async () => {
    const { app, resolveWorkspace } = appWith(async () => RESOLVED, {
      configuredApiKey: 'tp_configured',
    })

    const session = await app.request('http://192.168.1.20:3000/api/session')
    const data = await app.request('http://192.168.1.20:3000/api/quotes')

    expect(session.status).toBe(403)
    expect(await session.json()).toMatchObject({
      error: 'wrong_address',
      message: 'Open the app at its own address: the one APP_URL names, or localhost.',
    })
    expect(data.status).toBe(401)
    expect(await data.json()).toMatchObject({
      error: 'wrong_address',
      message: 'Open the app at its own address: the one APP_URL names, or localhost.',
    })
    expect(resolveWorkspace).not.toHaveBeenCalled()
  })
})

describe('single-tenant mode', () => {
  it('refuses a sign-in, so a second workspace cannot be opened in a one-workspace deployment', async () => {
    const { app, resolveWorkspace } = appWith(async () => RESOLVED, {
      configuredApiKey: 'tp_configured',
    })

    const response = await postSession(app, { apiKey: 'tp_someone_elses' })

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: 'single_tenant' })
    expect(resolveWorkspace).not.toHaveBeenCalled()
  })
})

describe('createQuotingServer', () => {
  it('checks an OIDC provider at startup, so a wrong issuer shows before anybody signs in', () => {
    appWith(async () => RESOLVED, { configuredApiKey: 'tp_configured', oidc: true })

    expect(mocks.checkProvider).toHaveBeenCalledWith(
      expect.objectContaining({ issuer: 'https://accounts.google.com' }),
    )
  })

  it('refuses a sign-in that does not fit the workspace access', () => {
    expect(() =>
      createQuotingServer({
        auth: { access: singleWorkspace('tp_configured'), signIn: { kind: 'api-key' } },
      }),
    ).toThrow(/oidcSignIn or noSignIn/)
  })

  it('logs an unexpected failure by its route, never the path, which can carry a pay token', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const app = createQuotingServer({ auth: AUTH, logger })
    app.get('/api/boom/:token', () => {
      throw new Error('boom')
    })

    const response = await app.request('/api/boom/pay-token-secret')

    expect(response.status).toBe(500)
    expect(logger.error).toHaveBeenCalledWith(
      'A request failed unexpectedly',
      expect.objectContaining({ method: 'GET', route: '/api/boom/:token', errorName: 'Error' }),
    )
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('pay-token-secret')
  })

  it('logs through the logger it is given, from its first line at startup', () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

    createQuotingServer({
      auth: { access: singleWorkspace('tp_configured'), signIn: noSignIn() },
      logger,
    })

    expect(logger.warn).toHaveBeenCalledWith(
      'Quoting runs with no sign-in: whoever reaches it uses it',
    )
  })
})

describe('the quoting API', () => {
  it('refuses a request carrying no API key, before it reaches the database', async () => {
    const { app } = appWith(async () => RESOLVED, { oidc: true })

    const response = await app.request('/api/quotes')

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ error: 'unauthorized' })
  })

  it('adds the routes its workspace access brings', async () => {
    const access = manyWorkspacesAccess({
      registerRoutes: (app) => app.get('/api/access-route', (c) => c.text('access')),
    })

    const app = createQuotingServer({ auth: { access, signIn: oidcSignIn(GOOGLE) } })

    expect(await (await app.request('/api/access-route')).text()).toBe('access')
  })

  it('has no way to delete the workspace in a single-workspace app: the workspace is the deployment’s own', async () => {
    const app = createQuotingServer({ auth: AUTH })

    expect((await app.request('/api/account', { method: 'DELETE' })).status).toBe(404)
  })
})

describe('the payment page API', () => {
  it('answers 404 to a link that is not even shaped like one, before it reaches the database', async () => {
    const { app } = appWith(async () => RESOLVED, { oidc: true })

    for (const [method, path] of [
      ['GET', '/api/pay/nope'],
      ['GET', '/api/pay/nope/logo'],
      ['GET', '/api/pay/nope/pdf'],
      ['POST', '/api/pay/nope/checkout'],
      ['POST', '/api/pay/nope/complete'],
      ['POST', '/api/pay/nope/purchase-order'],
    ] as const) {
      const response = await app.request(path, { method })
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ error: 'not_found' })
    }
  })

  it('has no webhook endpoint without a signing secret to verify deliveries against', async () => {
    // Registered only with STRIPE_WEBHOOK_SECRET: an unsigned webhook would let anyone claim any
    // session had completed.
    const single = { access: singleWorkspace('tp_key'), signIn: noSignIn() }
    for (const app of [
      createQuotingServer({ auth: AUTH }),
      createQuotingServer({ auth: single, payments: stripePayments(STRIPE_KEYS) }),
    ]) {
      for (const path of ['/api/stripe/webhook', '/api/stripe/connect-webhook']) {
        expect((await app.request(path, { method: 'POST' })).status).toBe(404)
      }
    }
  })

  it('adds the routes its payouts bring', async () => {
    const payouts = fakePayouts({
      registerRoutes: (app) => app.get('/api/payouts-route', (c) => c.text('payouts')),
    })

    const app = createQuotingServer({
      auth: { access: manyWorkspacesAccess(), signIn: oidcSignIn(GOOGLE) },
      payments: { ...stripePayments(STRIPE_KEYS), payouts },
    })

    expect(await (await app.request('/api/payouts-route')).text()).toBe('payouts')
  })

  it('refuses to start with payments that do not fit the workspace access', () => {
    expect(() =>
      createQuotingServer({
        auth: { access: singleWorkspace('tp_key'), signIn: noSignIn() },
        payments: { ...stripePayments(STRIPE_KEYS), payouts: fakePayouts() },
      }),
    ).toThrow('without payouts')
  })
})
