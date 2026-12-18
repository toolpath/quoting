import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { clearSessionCookie, writeSessionCookie } from './session-cookie'

const EXPIRES = new Date('2026-12-02T12:00:00Z')

const setCookieOf = async (appUrl: string, write: 'write' | 'clear') => {
  const app = new Hono()
  app.get('/', (c) => {
    if (write === 'write') {
      writeSessionCookie(c, appUrl, 'tok', EXPIRES)
    } else {
      clearSessionCookie(c, appUrl)
    }
    return c.body(null, 204)
  })
  return (await app.request('/')).headers.get('set-cookie')
}

describe('writeSessionCookie', () => {
  it('writes a __Host- cookie scripts cannot read over https, until the session ends', async () => {
    const header = await setCookieOf('https://quotes.example.com', 'write')

    expect(header).toMatch(/^__Host-quoting_session=tok;/)
    expect(header).toContain('Path=/')
    expect(header).toContain('Expires=Wed, 02 Dec 2026 12:00:00 GMT')
    expect(header).toContain('HttpOnly')
    expect(header).toContain('Secure')
    expect(header).toContain('SameSite=Lax')
    expect(header).not.toContain('Domain=')
  })

  it('writes a plain cookie where the app is served over http', async () => {
    const header = await setCookieOf('http://localhost:5173', 'write')

    expect(header).toMatch(/^quoting_session=tok;/)
    expect(header).not.toContain('Secure')
  })
})

describe('clearSessionCookie', () => {
  it('expires the cookie it wrote', async () => {
    const header = await setCookieOf('https://quotes.example.com', 'clear')

    expect(header).toMatch(/^__Host-quoting_session=;/)
    expect(header).toContain('Max-Age=0')
  })
})
