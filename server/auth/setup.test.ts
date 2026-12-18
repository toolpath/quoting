import { describe, expect, it } from 'vitest'
import { oidcSignIn, type OidcSignInOptions } from './setup'

const GOOGLE: OidcSignInOptions = {
  appUrl: 'https://quotes.example.com/',
  issuer: 'https://accounts.google.com',
  clientId: 'quoting',
  clientSecret: 'secret',
  allowedDomains: [' Example.com ', ''],
}

describe('oidcSignIn', () => {
  it('fills in the rest: the callback, the default scopes, a tidy allowlist', () => {
    expect(oidcSignIn(GOOGLE)).toEqual({
      kind: 'oidc',
      oidc: {
        issuer: 'https://accounts.google.com',
        clientId: 'quoting',
        clientSecret: 'secret',
        scopes: 'openid email profile',
        appUrl: 'https://quotes.example.com',
        redirectUri: 'https://quotes.example.com/api/auth/callback',
        allowedEmails: [],
        allowedDomains: ['example.com'],
        allowAnyUser: false,
        insecure: false,
        providerName: null,
      },
    })
  })

  it.each(['appUrl', 'issuer', 'clientId', 'clientSecret'] as const)(
    'refuses a blank %s',
    (option) => {
      expect(() => oidcSignIn({ ...GOOGLE, [option]: ' ' })).toThrow(`oidcSignIn needs ${option}.`)
    },
  )

  it('lets nobody in until it is told who may sign in', () => {
    expect(() => oidcSignIn({ ...GOOGLE, allowedDomains: [] })).toThrow(/who may sign in/)
    expect(oidcSignIn({ ...GOOGLE, allowedDomains: [], allowAnyUser: true })).toMatchObject({
      oidc: { allowAnyUser: true },
    })
  })

  it('allows a plain-http issuer only beside a plain-http app', () => {
    const local = { ...GOOGLE, issuer: 'http://sso.localtest.me:8080/realms/example' }

    expect(() => oidcSignIn(local)).toThrow(/must be https/)
    expect(oidcSignIn({ ...local, appUrl: 'http://localhost:5173' })).toMatchObject({
      oidc: { insecure: true },
    })
  })

  it('refuses an issuer or app address that is not a web address', () => {
    expect(() => oidcSignIn({ ...GOOGLE, issuer: 'accounts.google.com' })).toThrow(/http or https/)
    expect(() => oidcSignIn({ ...GOOGLE, appUrl: 'https://quotes.example.com/?x=1' })).toThrow(
      /appUrl \(APP_URL\) must be an http or https URL/,
    )
  })
})
