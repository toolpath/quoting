import { describe, expect, it } from 'vitest'
import { noSignIn, oidcSignIn, type OidcSignInOptions } from './setup'
import { singleWorkspace } from './single-workspace'

const GOOGLE: OidcSignInOptions = {
  appUrl: 'https://quotes.example.com/',
  issuer: 'https://accounts.google.com',
  clientId: 'quoting',
  clientSecret: 'secret',
  allowedDomains: [' Example.com ', ''],
}

describe('singleWorkspace', () => {
  it('refuses a blank key', () => {
    expect(() => singleWorkspace('  ')).toThrow(/needs a Toolpath API key/)
  })

  it.each([
    ['OIDC', oidcSignIn(GOOGLE)],
    ['no sign-in', noSignIn()],
  ])('takes %s', (_, signIn) => {
    expect(() => singleWorkspace('tp_k').checkSignIn(signIn)).not.toThrow()
  })

  it('refuses a pasted key, which would open a second organization', () => {
    expect(() => singleWorkspace('tp_k').checkSignIn({ kind: 'api-key' })).toThrow(
      /oidcSignIn or noSignIn/,
    )
  })

  it('serves one organization', () => {
    expect(singleWorkspace('tp_k').servesOne).toBe(true)
  })
})
