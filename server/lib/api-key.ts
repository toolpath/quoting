import { createHash } from 'node:crypto'

/**
 * What a Toolpath API key looks like, and how this app stores a reference to one.
 *
 * The pattern is the same superset the Engine API matches on: the `tp_` marker followed by the
 * key body, which is issued as 64 characters of `[a-zA-Z]`. Digits are accepted and the length
 * is a band rather than an exact 64, so a future change to the issued shape cannot start
 * rejecting live keys here. Anything outside it cannot be a key, so sign-in answers `invalid`
 * without spending a network round trip on it.
 */
const KEY_PATTERN = /^tp_[A-Za-z0-9]{32,100}$/

/** Length of the non-secret leading fragment shown in the UI where Toolpath gives no prefix. */
const KEY_START_LENGTH = 11

export const looksLikeApiKey = (apiKey: string): boolean => KEY_PATTERN.test(apiKey)

/**
 * SHA-256 of the key, base64url. What concurrent verifications of a key are shared under, so the
 * key itself is never a map's key.
 */
export const hashApiKey = (apiKey: string): string =>
  createHash('sha256').update(apiKey).digest('base64url')

/** The leading fragment of the key, safe to store and display. */
export const apiKeyStart = (apiKey: string): string => apiKey.slice(0, KEY_START_LENGTH)
