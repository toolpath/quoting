import { useCallback, useEffect, useState } from 'react'
import { ApiError } from '../api'
import { appFetch } from '../session'
import { isRecord } from './offer/guards'

/** A flagged part: something to come back to before the quote goes out, and what. */
export interface PartFlag {
  partId: string
  note: string
  flaggedAt: string
}

/**
 * The flag routes' own requests. The same credentials and the same refusal as the rest of the API
 * (`ApiError` with the server's sentence); kept here rather than in `api.ts` so flags can be added
 * to the parts list without changing how every other call is made.
 */
const SOMETHING_WENT_WRONG = 'Something went wrong. Try again.'

const call = async (path: string, init: RequestInit = {}): Promise<unknown> => {
  const hasBody = init.body !== undefined && init.body !== null && init.body !== ''
  let response: Response
  try {
    response = await appFetch(path, {
      ...init,
      headers: hasBody ? { 'content-type': 'application/json' } : {},
    })
  } catch (_error) {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0)
  }
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = isRecord(body) ? body['message'] : undefined
    throw new ApiError(
      typeof message === 'string' ? message : SOMETHING_WENT_WRONG,
      response.status,
    )
  }
  return body
}

const isPartFlag = (value: unknown): value is PartFlag =>
  isRecord(value) &&
  typeof value['partId'] === 'string' &&
  typeof value['note'] === 'string' &&
  typeof value['flaggedAt'] === 'string'

/** The field of an answer, or a refusal where the answer does not hold one. */
const fieldOf = <T>(body: unknown, field: string, isValue: (value: unknown) => value is T): T => {
  const value = isRecord(body) ? body[field] : undefined
  if (!isValue(value)) {
    throw new ApiError(SOMETHING_WENT_WRONG, 0)
  }
  return value
}

const isPartFlagList = (value: unknown): value is Array<PartFlag> =>
  Array.isArray(value) && value.every(isPartFlag)

export const fetchPartFlags = async (quoteId: string, revisionId: string) =>
  fieldOf(
    await call(`/api/quotes/${quoteId}/flags?revisionId=${encodeURIComponent(revisionId)}`),
    'flags',
    isPartFlagList,
  )

/** Flag a part, or change its note. */
export const flagPart = async (partId: string, note: string) =>
  fieldOf(
    await call(`/api/parts/${partId}/flag`, { method: 'PUT', body: JSON.stringify({ note }) }),
    'flag',
    isPartFlag,
  )

export const clearPartFlag = async (partId: string): Promise<void> => {
  await call(`/api/parts/${partId}/flag`, { method: 'DELETE' })
}

/**
 * The flags on one revision's parts, read again whenever `reload` changes — the quote page's own
 * reload counter, so a flag cleared by another action (No quote, a sign-off) is seen with the rest.
 * `set` writes one and shows it at once.
 */
export const usePartFlags = (quoteId: string, revisionId: string, reload: number) => {
  const [flags, setFlags] = useState<ReadonlyMap<string, PartFlag>>(new Map())

  useEffect(() => {
    let live = true
    fetchPartFlags(quoteId, revisionId)
      .then((next) => {
        if (live) {
          setFlags(new Map(next.map((flag) => [flag.partId, flag])))
        }
      })
      // A list that cannot read its flags still lists its parts; the next reload tries again.
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [quoteId, revisionId, reload])

  /** Flag with a note, change the note, or clear the flag (`null`). */
  const set = useCallback(async (partId: string, note: string | null) => {
    if (note === null) {
      await clearPartFlag(partId)
      setFlags((current) => {
        const next = new Map(current)
        next.delete(partId)
        return next
      })
      return
    }
    const flag = await flagPart(partId, note)
    setFlags((current) => new Map(current).set(partId, flag))
  }, [])

  return { flags, set }
}
