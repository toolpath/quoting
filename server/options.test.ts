import { afterEach, describe, expect, it, vi } from 'vitest'

// The settings are read once at import (`config.ts`), so each case stubs the env and re-imports.
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('optionsFromEnv', () => {
  it('builds the sign-in and payments from the environment, and leaves logging to the default', async () => {
    vi.resetModules()
    vi.stubEnv('TOOLPATH_API_KEY', 'tp_key')
    vi.stubEnv('QUOTING_OPEN_ACCESS', 'true')
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_1')
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_1')
    const { optionsFromEnv } = await import('./options')

    const options = optionsFromEnv()

    expect(options.auth.access.servesOne).toBe(true)
    expect(options.payments?.payouts).toBeNull()
    expect(options).not.toHaveProperty('logger')
  })
})

describe('paymentsFromEnv', () => {
  /** The payments a deployment with these settings is built with. */
  const paymentsWith = async (env: Record<string, string | undefined>) => {
    vi.resetModules()
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_1')
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_1')
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_platform')
    for (const [name, value] of Object.entries(env)) {
      vi.stubEnv(name, value)
    }
    const { paymentsFromEnv } = await import('./options')
    return paymentsFromEnv()
  }

  it('pays one business into its own account when TOOLPATH_API_KEY names it', async () => {
    expect(await paymentsWith({ TOOLPATH_API_KEY: 'tp_key' })).toEqual({
      stripe: {
        secretKey: 'sk_test_1',
        publishableKey: 'pk_test_1',
        webhookSecret: 'whsec_platform',
      },
      payouts: null,
    })
  })

  it('takes no payments without Stripe keys', async () => {
    expect(
      await paymentsWith({ STRIPE_SECRET_KEY: undefined, STRIPE_PUBLISHABLE_KEY: undefined }),
    ).toBeUndefined()
  })
})

describe('authFromEnv', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const OIDC_ENV = {
    APP_URL: 'https://quotes.example.com',
    OIDC_ISSUER: 'https://accounts.google.com',
    OIDC_CLIENT_ID: 'quoting',
    OIDC_CLIENT_SECRET: 'secret',
    OIDC_ALLOWED_DOMAINS: 'Example.com, shop.example ',
  }

  /** The sign-in options a process started with exactly these settings builds. */
  const loadAuth = async (settings: Record<string, string>) => {
    vi.resetModules()
    for (const name of [
      'TOOLPATH_API_KEY',
      'QUOTING_OPEN_ACCESS',
      'APP_URL',
      'OIDC_ISSUER',
      'OIDC_CLIENT_ID',
      'OIDC_CLIENT_SECRET',
      'OIDC_SCOPES',
      'OIDC_ALLOWED_EMAILS',
      'OIDC_ALLOWED_DOMAINS',
      'OIDC_ALLOW_ANY_USER',
      'OIDC_PROVIDER_NAME',
      'QUOTING_KEY_ENCRYPTION_KEY',
    ]) {
      vi.stubEnv(name, settings[name])
    }
    const { authFromEnv } = await import('./options')
    return authFromEnv()
  }

  it.each([
    ['unset', {}],
    ['blank, as a leftover empty line in .env', { TOOLPATH_API_KEY: '   ' }],
  ])(
    'refuses to start with TOOLPATH_API_KEY %s: the app serves one organization',
    async (_, env) => {
      await expect(loadAuth(env)).rejects.toThrow(/serves one organization: set TOOLPATH_API_KEY/)
    },
  )

  it('refuses to start a single-workspace deployment that does not say how people sign in', async () => {
    // Such a deployment once let in whoever reached it.
    await expect(loadAuth({ TOOLPATH_API_KEY: 'tp_k' })).rejects.toThrow(/say how people sign in/)
    await expect(
      loadAuth({ TOOLPATH_API_KEY: 'tp_k', QUOTING_OPEN_ACCESS: 'false' }),
    ).rejects.toThrow(/say how people sign in/)
  })

  it('opens only for exactly "true", failing closed on anything else', async () => {
    for (const value of ['TRUE', '1', 'yes', 'true ']) {
      await expect(
        loadAuth({ TOOLPATH_API_KEY: 'tp_k', QUOTING_OPEN_ACCESS: value }),
      ).rejects.toThrow(/say how people sign in/)
    }
  })

  it('ignores blank OIDC lines left in .env', async () => {
    const blank = { OIDC_ISSUER: '', OIDC_CLIENT_ID: '  ' }

    expect(
      await loadAuth({ TOOLPATH_API_KEY: 'tp_k', QUOTING_OPEN_ACCESS: 'true', ...blank }),
    ).toMatchObject({ signIn: { kind: 'none' } })
  })

  it('refuses both OIDC and open access', async () => {
    await expect(
      loadAuth({ TOOLPATH_API_KEY: 'tp_k', QUOTING_OPEN_ACCESS: 'true', ...OIDC_ENV }),
    ).rejects.toThrow(/Choose one/)
  })

  it('lets a single-workspace deployment choose no sign-in on purpose', async () => {
    const auth = await loadAuth({ TOOLPATH_API_KEY: 'tp_k', QUOTING_OPEN_ACCESS: 'true' })

    expect(auth.access.servesOne).toBe(true)
    expect(auth.signIn).toEqual({ kind: 'none', appUrl: null })
  })

  it('gives open access APP_URL, so requests to other names are refused', async () => {
    const auth = await loadAuth({
      TOOLPATH_API_KEY: 'tp_k',
      QUOTING_OPEN_ACCESS: 'true',
      APP_URL: 'https://quotes.example.com',
    })

    expect(auth.signIn).toEqual({ kind: 'none', appUrl: 'https://quotes.example.com' })
  })

  it('reads the OIDC settings, with the callback built on APP_URL', async () => {
    expect((await loadAuth({ TOOLPATH_API_KEY: 'tp_k', ...OIDC_ENV })).signIn).toEqual({
      kind: 'oidc',
      oidc: {
        issuer: 'https://accounts.google.com',
        clientId: 'quoting',
        clientSecret: 'secret',
        scopes: 'openid email profile',
        appUrl: 'https://quotes.example.com',
        redirectUri: 'https://quotes.example.com/api/auth/callback',
        allowedEmails: [],
        allowedDomains: ['example.com', 'shop.example'],
        allowAnyUser: false,
        insecure: false,
        providerName: null,
      },
    })
  })

  it('names the provider on the sign-in button with OIDC_PROVIDER_NAME, and a blank name is none', async () => {
    const named = await loadAuth({
      TOOLPATH_API_KEY: 'tp_k',
      ...OIDC_ENV,
      OIDC_PROVIDER_NAME: ' Toolpath ',
    })
    const blank = await loadAuth({
      TOOLPATH_API_KEY: 'tp_k',
      ...OIDC_ENV,
      OIDC_PROVIDER_NAME: '  ',
    })

    expect(named.signIn).toMatchObject({ oidc: { providerName: 'Toolpath' } })
    expect(blank.signIn).toMatchObject({ oidc: { providerName: null } })
  })

  it.each([
    ['APP_URL', /needs APP_URL/],
    ['OIDC_ISSUER', /needs OIDC_ISSUER/],
    ['OIDC_CLIENT_ID', /needs OIDC_CLIENT_ID/],
    ['OIDC_CLIENT_SECRET', /needs OIDC_CLIENT_SECRET/],
  ])('refuses OIDC without %s', async (missing, message) => {
    const settings = Object.fromEntries(
      Object.entries({ TOOLPATH_API_KEY: 'tp_k', ...OIDC_ENV }).filter(
        ([name]) => name !== missing,
      ),
    )

    await expect(loadAuth(settings)).rejects.toThrow(message)
  })

  it('refuses OIDC that does not say who may sign in', async () => {
    const { OIDC_ALLOWED_DOMAINS: _, ...rest } = OIDC_ENV

    await expect(loadAuth({ TOOLPATH_API_KEY: 'tp_k', ...rest })).rejects.toThrow(/who may sign in/)
    expect(
      (
        await loadAuth({
          TOOLPATH_API_KEY: 'tp_k',
          ...rest,
          OIDC_ALLOW_ANY_USER: 'true',
        })
      ).signIn,
    ).toMatchObject({ oidc: { allowAnyUser: true } })
  })

  it('allows a plain-http issuer only beside a plain-http APP_URL', async () => {
    const local = {
      TOOLPATH_API_KEY: 'tp_k',
      ...OIDC_ENV,
      OIDC_ISSUER: 'http://sso.localtest.me:8080/realms/example',
    }

    await expect(loadAuth(local)).rejects.toThrow(/must be https/)
    expect((await loadAuth({ ...local, APP_URL: 'http://localhost:5173' })).signIn).toMatchObject({
      oidc: { insecure: true },
    })
  })
})
