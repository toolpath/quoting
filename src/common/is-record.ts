/** Any non-null object, arrays included, read as a bag of fields to check one by one. */
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** A plain record of fields: an object that is not an array, such as a parsed JSON body. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
