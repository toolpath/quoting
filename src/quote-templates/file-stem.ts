/**
 * A quote's reference made safe for a file name and a `Content-Disposition` header: "Q-1042 / A"
 * reads "Q-1042-A", and a quote with none "quote". Every document a quote is saved as starts here.
 */
export const fileStem = (reference: string | null): string =>
  (reference ?? 'quote').replace(/[^a-z0-9_-]+/gi, '-') || 'quote'
