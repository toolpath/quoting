import { useCallback, useEffect, useMemo, useState } from 'react'

export interface ProfilesState<Summary> {
  profiles: Array<Summary>
  loading: boolean
  error: string | null
  reload: () => void
}

/**
 * One kind of the workspace's profiles.
 *
 * Loaded per surface rather than held in a context: profiles change rarely and are only ever needed
 * by the page or dialog that has just been opened, so fetching when one opens is both simpler and
 * fresher than keeping a copy that has to be told when it is stale.
 */
export const useProfiles = <Summary>(
  list: () => Promise<Array<Summary>>,
): ProfilesState<Summary> => {
  const [profiles, setProfiles] = useState<Array<Summary>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  // Loading again from the render that asks for another list or a reload, not from the effect.
  const [loadingFor, setLoadingFor] = useState({ list, nonce })
  if (loadingFor.list !== list || loadingFor.nonce !== nonce) {
    setLoadingFor({ list, nonce })
    setLoading(true)
  }

  useEffect(() => {
    let cancelled = false
    list()
      .then((next) => {
        if (!cancelled) {
          setProfiles(next)
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load profiles.')
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [list, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  // The same state while nothing in it changes: a page may hand it on to what it memoizes.
  return useMemo(() => ({ profiles, loading, error, reload }), [profiles, loading, error, reload])
}
