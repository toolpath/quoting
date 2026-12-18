import { useCallback, useEffect, useState } from 'react'
import { fetchCustomers, type Customer } from '../api'

export interface CustomersState {
  customers: Array<Customer>
  loading: boolean
  error: string | null
  reload: () => void
}

/**
 * The workspace's customers.
 *
 * Loaded per surface rather than held in a context, as the profiles are: the list is wanted by a
 * modal that has just been opened, so fetching when one opens is both simpler and fresher than
 * keeping a copy that has to be told when it is stale.
 */
export const useCustomers = (): CustomersState => {
  const [customers, setCustomers] = useState<Array<Customer>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchCustomers()
      .then(({ customers: next }) => {
        if (!cancelled) {
          setCustomers(next)
          setError(null)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load customers.')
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
  }, [nonce])

  const reload = useCallback(() => {
    setLoading(true)
    setNonce((n) => n + 1)
  }, [])
  return { customers, loading, error, reload }
}
