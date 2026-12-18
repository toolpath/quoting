import { afterEach, describe, expect, it, vi } from 'vitest'
import { TEST_ENV } from '../test/env'

// config.ts reads process.env once at import and freezes the result, so each case stubs the env
// and re-imports the module fresh.
const loadPort = async (port: string | undefined): Promise<number> => {
  vi.resetModules()
  vi.stubEnv('PORT', port)
  const { config } = await import('./config')
  return config.server.port
}

describe('config.server.port', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('falls back to 3000 when PORT is unset', async () => {
    // Regression: optional() maps unset to null and Number(null) is 0, so the parser must not treat
    // an unset PORT as 0 — serve() reads port 0 as "any free port" and the health probe misses it.
    expect(await loadPort(undefined)).toBe(3000)
  })

  it('falls back to 3000 when PORT is blank or not a number', async () => {
    expect(await loadPort('')).toBe(3000)
    expect(await loadPort('  ')).toBe(3000)
    expect(await loadPort('http')).toBe(3000)
  })

  it('honours a real PORT', async () => {
    expect(await loadPort('8080')).toBe(8080)
  })
})

describe('config.stripe', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const loadStripe = async (secret: string | undefined, publishable: string | undefined) => {
    vi.resetModules()
    vi.stubEnv('STRIPE_SECRET_KEY', secret)
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', publishable)
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', undefined)
    const { config } = await import('./config')
    return config.stripe
  }

  it('is off when neither key is set, which is the default', async () => {
    expect(await loadStripe(undefined, undefined)).toBeNull()
    expect(await loadStripe('', '  ')).toBeNull()
  })

  it('is on with both keys', async () => {
    expect(await loadStripe('sk_test_1', 'pk_test_1')).toEqual({
      secretKey: 'sk_test_1',
      publishableKey: 'pk_test_1',
      webhookSecret: null,
    })
  })

  it('refuses one key without the other, so a half-configured deployment fails at startup', async () => {
    // A checkout that the server can open but the browser cannot mount — or the reverse — would
    // fail on a customer's payment page, which is the last place to learn about it.
    await expect(loadStripe('sk_test_1', undefined)).rejects.toThrow('STRIPE_PUBLISHABLE_KEY')
    await expect(loadStripe(undefined, 'pk_test_1')).rejects.toThrow('STRIPE_SECRET_KEY')
  })
})

describe('config.server.appUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const loadAppUrl = async (value: string | undefined): Promise<string | null> => {
    vi.resetModules()
    vi.stubEnv('APP_URL', value)
    const { config } = await import('./config')
    return config.server.appUrl
  }

  it('is null when APP_URL is unset or blank', async () => {
    expect(await loadAppUrl(undefined)).toBeNull()
    expect(await loadAppUrl('  ')).toBeNull()
  })

  it('drops the trailing slash and keeps a base path', async () => {
    expect(await loadAppUrl('https://quotes.example.com/')).toBe('https://quotes.example.com')
    expect(await loadAppUrl('http://localhost:5173')).toBe('http://localhost:5173')
    expect(await loadAppUrl('https://example.com/quotes/')).toBe('https://example.com/quotes')
  })

  it('refuses a value that is not an http or https URL', async () => {
    await expect(loadAppUrl('quotes.example.com')).rejects.toThrow('APP_URL')
    await expect(loadAppUrl('ftp://example.com')).rejects.toThrow('APP_URL')
  })

  it('refuses credentials, a query or a fragment, which would land mid-link', async () => {
    await expect(loadAppUrl('https://user:pw@example.com')).rejects.toThrow('APP_URL')
    await expect(loadAppUrl('https://example.com/?x=1')).rejects.toThrow('APP_URL')
    await expect(loadAppUrl('https://example.com/#top')).rejects.toThrow('APP_URL')
  })
})

describe('config.toolpath.apiUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const loadApiUrl = async (value: string | undefined): Promise<string> => {
    vi.resetModules()
    vi.stubEnv('TOOLPATH_API_URL', value)
    const { config } = await import('./config')
    return config.toolpath.apiUrl
  }

  it("is Toolpath's production API when TOOLPATH_API_URL is unset or blank", async () => {
    expect(await loadApiUrl(undefined)).toBe('https://api.toolpath.com')
    expect(await loadApiUrl(' ')).toBe('https://api.toolpath.com')
  })

  it('honours TOOLPATH_API_URL', async () => {
    expect(await loadApiUrl('http://localhost:4000')).toBe('http://localhost:4000')
  })

  it('is not production in a test run, whose settings (test/env.ts) point it nowhere', async () => {
    vi.resetModules()
    const { config } = await import('./config')
    expect(config.toolpath.apiUrl).toBe(TEST_ENV.TOOLPATH_API_URL)
  })
})

describe('config.storage, the filesystem store', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const loadSigningSecret = async (value: string | undefined): Promise<string | null> => {
    vi.resetModules()
    vi.stubEnv('STORAGE_DRIVER', undefined)
    vi.stubEnv('ARTIFACT_URL_SECRET', value)
    const { config } = await import('./config')
    return config.storage.driver === 'fs' ? config.storage.signingSecret : null
  }

  it('has no signing secret of its own, so no deployment signs with a known one', async () => {
    expect(await loadSigningSecret(undefined)).toBeNull()
    expect(await loadSigningSecret('')).toBeNull()
  })

  it('signs with ARTIFACT_URL_SECRET', async () => {
    expect(await loadSigningSecret('a-long-random-value')).toBe('a-long-random-value')
  })
})
