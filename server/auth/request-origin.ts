import type { Context } from 'hono'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Host names that only ever mean this machine: a page elsewhere cannot send one. */
const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Whether a request only reads: a page on another site may send it, but never sees the answer. */
export const isSafeMethod = (c: Context): boolean => SAFE_METHODS.has(c.req.method)

/**
 * Whether the browser says this request came from the app's own pages. `Sec-Fetch-Site` where the
 * browser sends it; otherwise an `Origin` equal to the app's.
 */
export const isSameOrigin = (c: Context, appOrigin: string): boolean =>
  c.req.header('sec-fetch-site') === 'same-origin' || c.req.header('origin') === appOrigin

/**
 * Whether a request was sent to the app's own address: `APP_URL`'s host, or a loopback name.
 * A site that points its own name at this machine (DNS rebinding) reaches the app under that name.
 */
export const isOwnHost = (c: Context, appUrl: string | null): boolean => {
  const { host, hostname } = new URL(c.req.url)
  return (appUrl !== null && host === new URL(appUrl).host) || LOOPBACK_NAMES.has(hostname)
}

/**
 * The origin a request was sent to, from its own URL (its Host header). Forwarded headers never
 * count here, unlike the link-building `requestOrigin` of `server/routes/http.ts`.
 */
export const ownOriginOf = (c: Context): string => new URL(c.req.url).origin
