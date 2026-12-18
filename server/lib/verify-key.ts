import { hashApiKey, looksLikeApiKey } from './api-key'
import { ResponseError, type KeyValidationResponse } from '@toolpath/api'
import { engineClient } from './engine'
import { coalesce } from './in-flight'

/**
 * The derived state of a key, as the Toolpath API reports it:
 *   active  — usable now
 *   revoked — the key was disabled
 *   expired — the key is past its expiry
 *   invalid — no such key
 */
export type KeyStatus = 'active' | 'revoked' | 'expired' | 'invalid'

export interface KeyVerification {
  valid: boolean
  status: KeyStatus
  /**
   * Who the key is, on a valid key only: its Toolpath (Portal) organization, Portal's stable id for
   * the key, and its non-secret prefix. Absent from an Engine too old to report them.
   */
  orgId?: string | undefined
  keyId?: string | undefined
  keyPrefix?: string | undefined
}

/**
 * Toolpath could not say whether a key works, or which organization it belongs to: a request
 * answers 503 rather than being refused for it, and is never served from a local lookup instead.
 */
export class VerificationUnavailable extends Error {
  constructor() {
    super('Toolpath key verification unavailable')
    this.name = 'VerificationUnavailable'
  }
}

/**
 * Toolpath rejected a request's key: revoked, expired or unknown. Answered 401 with the key's status,
 * as a sign-in is (`keyRejection` in `routes/http.ts`).
 */
export class KeyRejected extends Error {
  readonly status: KeyStatus

  constructor(status: KeyStatus) {
    super(`Toolpath rejected the key as ${status}`)
    this.name = 'KeyRejected'
    this.status = status
  }
}

/** A working Toolpath key of another organization than the one this deployment serves (403). */
export class ForeignKey extends Error {
  constructor() {
    super('The key belongs to another organization')
    this.name = 'ForeignKey'
  }
}

/**
 * How long a key's validation may take: it stands in front of every request this app serves. One
 * that takes longer is unavailable (503), never a rejection.
 */
export const KEY_VALIDATION_TIMEOUT_MS = 5000

const KEY_STATUSES: ReadonlyArray<unknown> = ['active', 'revoked', 'expired', 'invalid']

const isKeyStatus = (value: unknown): value is KeyStatus => KEY_STATUSES.includes(value)

/** A string worth keeping from the body, or nothing. */
const given = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** Verifications under way, by the key's hash: never the key itself. Nothing outlives its call. */
const verifying = new Map<string, Promise<KeyVerification>>()

/**
 * Verify an API key against `POST /v1/keys/validate`, the public endpoint built for exactly
 * this — a bring-your-own-key sign-in. It answers 200 for a usable key and 401 for a missing,
 * revoked, expired, or unknown one, both with the same body. So a non-2xx is not on its own a
 * failure here; only a response that is neither is.
 *
 * A transport failure or an unexpected response throws rather than resolving to `invalid`. The
 * difference matters to the person signing in: "we could not reach Toolpath" is worth retrying
 * and "that key does not work" is not, and reporting the first as the second sends them off to
 * hunt for a problem with a key that is fine.
 *
 * Every request is verified, so a page's requests arriving together with one key share one call
 * (`coalesce`); none is cached past it, which is what makes a revocation stop the key on its next request.
 */
export const verifyApiKey = async (apiKey: string): Promise<KeyVerification> => {
  // Saves the round trip on a typo or a pasted fragment, and matches how the Engine API itself
  // answers a malformed key.
  if (!looksLikeApiKey(apiKey)) {
    return { valid: false, status: 'invalid' }
  }
  return coalesce(verifying, hashApiKey(apiKey), () => askToolpath(apiKey))
}

/**
 * What Toolpath answered, believed only where it holds together: a usable key is 200 with
 * `valid: true` and `status: 'active'`; a key that does not work is 401 with `valid: false` and
 * another known status. Anything else — another status, an unreadable or inconsistent body — throws,
 * and is unavailable (503), never taken as a usable key nor as a rejection.
 */
const askToolpath = async (apiKey: string): Promise<KeyVerification> => {
  let answered: number
  let body: unknown
  try {
    const answer = await engineClient(apiKey).keys.validateKeyRaw({
      signal: AbortSignal.timeout(KEY_VALIDATION_TIMEOUT_MS),
    })
    answered = answer.raw.status
    body = await answer.value()
  } catch (error) {
    if (!(error instanceof ResponseError)) {
      throw error
    }
    answered = error.response.status
    body = await error.response.json().catch(() => null)
  }
  const { valid, status, orgId, keyId, keyPrefix } = (
    typeof body === 'object' && body !== null ? body : {}
  ) as Partial<KeyValidationResponse>
  if (answered === 200 && valid === true && status === 'active') {
    return { valid, status, orgId: given(orgId), keyId: given(keyId), keyPrefix: given(keyPrefix) }
  }
  // Who a key is counts only for a key that works.
  if (answered === 401 && valid === false && isKeyStatus(status) && status !== 'active') {
    return { valid, status }
  }
  throw new Error(`Toolpath key validation answered ${answered} with an unrecognized body`)
}
