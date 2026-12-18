import { createHmac, timingSafeEqual } from 'node:crypto'
import { isRecord } from '../../src/common/is-record'
import { config } from '../config'
import { getDb } from '../data/db'
import { PartArtifact, type ArtifactKind } from '../data/entities/part-artifact'
import { getObjectStore } from './storage'

/**
 * Turning a stored artifact into a URL the browser — and the third-party viewer inside it — can
 * fetch without credentials.
 *
 * The viewer draws a part by fetching the mesh URLs on its report directly, with no `Authorization`
 * header, the way it would fetch a presigned link. So a durable copy has to be reachable the same
 * way: S3 mints a real presigned URL and we hand that straight over; the filesystem store has no
 * public URL, so this signs a short-lived token and serves the bytes back through the app's own
 * `/api/artifacts/:token` route. Either way the URL is unguessable and expires — a stored artifact
 * is one workspace's, and a plain `/parts/{id}/…` path would be neither.
 */

/** How long a signed filesystem URL stays valid. Matches the S3 presign window. */
const SIGNED_URL_TTL_SECONDS = 900

/**
 * A URL for the stored copy of a part's artifact, or null when this app holds none.
 *
 * Null is the signal to fall back to Engine's own (live) URL — within the fifteen days it still
 * has the data — so a caller rewrites a report's URL to this only when the durable copy exists.
 */
export const durableArtifactUrl = async (
  partId: string,
  kind: ArtifactKind,
): Promise<string | null> => {
  await getDb()
  const artifact = await PartArtifact.findOne({ where: { partId, kind } })
  if (!artifact) {
    return null
  }
  const presigned = await getObjectStore().presignGet(artifact.storageKey)
  if (presigned) {
    return presigned
  }
  return signedLocalUrl(artifact.storageKey, artifact.contentType)
}

interface ArtifactToken {
  /** The object store key to serve. */
  key: string
  /** What to serve it as. */
  contentType: string
  /** Expiry, epoch seconds. */
  expiresAt: number
}

/** The signed `/api/artifacts/:token` URL the filesystem store serves through the app. */
const signedLocalUrl = (key: string, contentType: string): string => {
  const expiresAt = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS
  const payload = encode({ key, contentType, expiresAt })
  return `/api/artifacts/${payload}.${sign(payload)}`
}

/**
 * The artifact a signed token names, or null when the token is unsigned, tampered, or expired.
 *
 * The signature is checked before the expiry, and compared in constant time, so a token cannot be
 * forged to name another workspace's object nor its own lifetime extended.
 */
export const verifyArtifactToken = (token: string): { key: string; contentType: string } | null => {
  const dot = token.lastIndexOf('.')
  if (dot <= 0) {
    return null
  }
  const payload = token.slice(0, dot)
  const signature = token.slice(dot + 1)
  if (!signaturesMatch(sign(payload), signature)) {
    return null
  }
  const decoded = decode(payload)
  if (!decoded || decoded.expiresAt < Math.floor(Date.now() / 1000)) {
    return null
  }
  return { key: decoded.key, contentType: decoded.contentType }
}

/**
 * The signing secret, which only the filesystem store has. Signing is reached only when
 * `presignGet` returns null — i.e. under the `fs` driver — so the first throw never happens in
 * practice; it narrows the discriminated `config.storage` for the type checker and fails loudly if
 * the invariant is ever broken.
 *
 * The secret has no default: with a known one, anybody could sign a link to any stored file.
 */
const signingSecret = (): string => {
  if (config.storage.driver !== 'fs') {
    throw new Error('Artifact URL signing is only used by the filesystem store.')
  }
  if (config.storage.signingSecret === null) {
    throw new Error(
      'The filesystem store (STORAGE_DRIVER=fs) signs the links to its files with ' +
        'ARTIFACT_URL_SECRET, which is not set. Set it to a long random value, for example the ' +
        'output of `openssl rand -hex 32`, or use STORAGE_DRIVER=s3.',
    )
  }
  return config.storage.signingSecret
}

/** Refuses a filesystem store that could not sign: at startup, not at the first file opened. */
export const checkArtifactSecret = (): void => {
  signingSecret()
}

const sign = (payload: string): string =>
  createHmac('sha256', signingSecret()).update(payload).digest('base64url')

/** The signing function, exposed for tests only so they mint a token the way the code does. */
export { sign as __signArtifactPayload }

/** Constant-time equality that tolerates a length mismatch without throwing. */
const signaturesMatch = (a: string, b: string): boolean => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

const encode = (token: ArtifactToken): string =>
  Buffer.from(JSON.stringify(token)).toString('base64url')

const decode = (payload: string): ArtifactToken | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return isRecord(parsed) &&
      typeof parsed.key === 'string' &&
      typeof parsed.contentType === 'string' &&
      typeof parsed.expiresAt === 'number'
      ? { key: parsed.key, contentType: parsed.contentType, expiresAt: parsed.expiresAt }
      : null
  } catch (_error) {
    return null
  }
}
