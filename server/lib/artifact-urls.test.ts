import { describe, expect, it } from 'vitest'
import { TEST_ENV } from '../../test/env'
import { config } from '../config'
import { __signArtifactPayload as signArtifactPayload, verifyArtifactToken } from './artifact-urls'

/** Rebuild the token shape the fs driver mints, so the test signs the way the code does. */
const tokenFor = (payload: Record<string, unknown>): string => {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${encoded}.${signArtifactPayload(encoded)}`
}

const future = () => Math.floor(Date.now() / 1000) + 900
const past = () => Math.floor(Date.now() / 1000) - 1

describe('verifyArtifactToken', () => {
  it('accepts a well-signed, unexpired token and returns what to serve', () => {
    const token = tokenFor({
      key: 'orgs/o1/parts/p1/mesh.glb',
      contentType: 'model/gltf-binary',
      expiresAt: future(),
    })
    expect(verifyArtifactToken(token)).toEqual({
      key: 'orgs/o1/parts/p1/mesh.glb',
      contentType: 'model/gltf-binary',
    })
  })

  it('rejects a token whose payload was tampered with — the signature no longer matches', () => {
    const encoded = Buffer.from(
      JSON.stringify({
        key: 'orgs/o1/parts/p1/mesh.glb',
        contentType: 'model/gltf-binary',
        expiresAt: future(),
      }),
    ).toString('base64url')
    const signature = signArtifactPayload(encoded)
    const forged = Buffer.from(
      JSON.stringify({
        key: 'orgs/other/parts/p9/mesh.glb',
        contentType: 'model/gltf-binary',
        expiresAt: future(),
      }),
    ).toString('base64url')
    expect(verifyArtifactToken(`${forged}.${signature}`)).toBeNull()
  })

  it('rejects an expired token even when correctly signed', () => {
    const token = tokenFor({
      key: 'orgs/o1/parts/p1/mesh.glb',
      contentType: 'model/gltf-binary',
      expiresAt: past(),
    })
    expect(verifyArtifactToken(token)).toBeNull()
  })

  it('rejects a malformed token', () => {
    expect(verifyArtifactToken('not-a-token')).toBeNull()
    expect(verifyArtifactToken('')).toBeNull()
    expect(verifyArtifactToken('.sig')).toBeNull()
  })

  it('signs with the configured secret', () => {
    // A guard that the secret is wired, not a fixed value: the test run sets one (`test/env.ts`).
    // It lives on the `fs` shape of the storage config; the tests run under the default `fs` driver.
    expect(config.storage.driver).toBe('fs')
    if (config.storage.driver === 'fs') {
      expect(config.storage.signingSecret).toBe(TEST_ENV.ARTIFACT_URL_SECRET)
    }
  })
})
