/**
 * New and Ready to send are one filter, Not sent: telling them apart needs every part's sign-off,
 * which nothing stores, so SQL cannot read it before paging.
 */
export const LIST_STATUSES = ['not-sent', 'sent', 'won', 'lost'] as const

export type ListStatus = (typeof LIST_STATUSES)[number]

export const isListStatus = (value: unknown): value is ListStatus =>
  typeof value === 'string' && (LIST_STATUSES as ReadonlyArray<string>).includes(value)

/** Kept relative in the address, so a saved "Last 7 days" stays the last seven days. */
export const CREATED_PRESETS = ['today', 'last_7_days', 'last_30_days', 'last_12_months'] as const

export type CreatedPreset = (typeof CREATED_PRESETS)[number]

const isCreatedPreset = (value: unknown): value is CreatedPreset =>
  typeof value === 'string' && (CREATED_PRESETS as ReadonlyArray<string>).includes(value)

/** Empty or null is no filter. */
export interface QuoteFilters {
  /** Quotes carrying any of these tags. */
  tagIds: Array<string>
  status: ListStatus | null
  customerId: string | null
  /** A span back from now; or else `from` and `to`, never both. */
  created: CreatedPreset | null
  /** The first and last days created, `YYYY-MM-DD`, on the reader's own calendar. */
  from: string | null
  to: string | null
}

export const NO_FILTERS: QuoteFilters = {
  tagIds: [],
  status: null,
  customerId: null,
  created: null,
  from: null,
  to: null,
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

const day = (value: string | null): string | null => (value && DAY.test(value) ? value : null)

/** An id's shape, as the server reads one (`UUID` in `server/routes/http.ts`). */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * What is not a filter is ignored, as the server ignores it, so the bar never shows a filter the
 * list is not under. A preset beside days, which only a hand-written address has, wins.
 */
export const readQuoteFilters = (params: URLSearchParams): QuoteFilters => {
  const status = params.get('status')
  const customer = params.get('customer')
  const created = params.get('created')
  const preset = isCreatedPreset(created) ? created : null
  return {
    tagIds: [...new Set(params.getAll('tag').filter((id) => ID.test(id)))],
    status: isListStatus(status) ? status : null,
    customerId: customer && ID.test(customer) ? customer : null,
    created: preset,
    from: preset ? null : day(params.get('from')),
    to: preset ? null : day(params.get('to')),
  }
}

export const hasFilters = (filters: QuoteFilters): boolean =>
  filters.tagIds.length > 0 ||
  filters.status !== null ||
  filters.customerId !== null ||
  filters.created !== null ||
  filters.from !== null ||
  filters.to !== null

/** The filters as params, `days` saying when they were created; what is not set is left out. */
const filterParams = (
  filters: QuoteFilters,
  days: Record<string, string | null>,
): Array<[string, string]> => {
  const params: Array<[string, string | null]> = [
    ...filters.tagIds.map((id): [string, string] => ['tag', id]),
    ['status', filters.status],
    ['customer', filters.customerId],
    ...Object.entries(days),
  ]
  return params.filter((param): param is [string, string] => Boolean(param[1]))
}

/** Back on page one: a narrowed list starts over, as a new search does. */
export const withQuoteFilters = (
  params: URLSearchParams,
  filters: QuoteFilters,
): URLSearchParams => {
  const next = new URLSearchParams(params)
  for (const key of ['page', 'tag', 'status', 'customer', 'created', 'from', 'to']) {
    next.delete(key)
  }
  const { created, from, to } = filters
  for (const [key, value] of filterParams(filters, { created, from, to })) {
    next.append(key, value)
  }
  return next
}

/** Local midnight at the start of a `YYYY-MM-DD` day, `after` days later. */
const midnight = (value: string, after = 0): string => {
  const [year, month, date] = value.split('-').map(Number)
  if (year === undefined || month === undefined || date === undefined) {
    throw new RangeError('Invalid time value')
  }
  return new Date(year, month - 1, date + after).toISOString()
}

/** As legacy reckoned it: Today from this morning's midnight, the others from this moment back. */
const presetStart = (preset: CreatedPreset, now: Date): Date => {
  const start = new Date(now)
  switch (preset) {
    case 'today':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate())
    case 'last_7_days':
      start.setDate(start.getDate() - 7)
      return start
    case 'last_30_days':
      start.setDate(start.getDate() - 30)
      return start
    case 'last_12_months':
      start.setFullYear(start.getFullYear() - 1)
      return start
  }
}

/**
 * Days are bounded on the reader's own calendar, as the list shows its dates: from the first day's
 * midnight up to, not including, the midnight after the last.
 */
export const quoteFilterParams = (filters: QuoteFilters, now = new Date()): URLSearchParams =>
  new URLSearchParams(
    filterParams(filters, {
      createdFrom: filters.from
        ? midnight(filters.from)
        : filters.created && presetStart(filters.created, now).toISOString(),
      createdTo: filters.to && midnight(filters.to, 1),
    }),
  )
