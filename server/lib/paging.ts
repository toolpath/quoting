/** One page of a listing; every list query takes and honors it. */
export const PAGE_SIZE = 25

/** 1-based; anything unrecognized — absent, junk, zero, negative — is page one. */
export const parsePage = (value: string | null): number => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1
}

/** Trimmed, so absent and whitespace both mean an unfiltered listing. */
export const parseSearch = (value: string | null): string => (value ?? '').trim()

/** Never zero: an empty listing still has a page one to stand on. */
export const pageCountFor = (total: number): number => Math.max(1, Math.ceil(total / PAGE_SIZE))

/** Escape a user's search text so `%` and `_` are matched literally by ILIKE. */
export const containsPattern = (value: string): string =>
  `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
