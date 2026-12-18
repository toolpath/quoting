import type { ClientErrorStatusCode, ContentfulStatusCode } from 'hono/utils/http-status'

/**
 * A 4xx status another service answered. Hono writes whatever number it is given; its type only
 * names the codes it knows.
 */
export const isClientError = (status: number): status is ClientErrorStatusCode =>
  status >= 400 && status < 500

/** A status another service answered that a response with a body can carry. */
export const isContentfulStatus = (status: number): status is ContentfulStatusCode =>
  status >= 200 && status <= 599 && status !== 204 && status !== 205 && status !== 304
