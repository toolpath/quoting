import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type FC,
  type ReactNode,
} from 'react'
import { fetchBusiness } from '../api'
import { DEFAULT_CURRENCY } from '../common/currencies'

interface AccountCurrency {
  /** The one currency every price the account quotes is in. */
  currency: string
  /** Called when the business settings save a new one, so every figure on screen follows. */
  setCurrency: (currency: string) => void
}

const AccountCurrencyContext = createContext<AccountCurrency | null>(null)

/**
 * The account's currency, read once when the signed-in app mounts and kept current by the business
 * settings in Settings → Account Settings, which is where it is set. A context because rates, materials and totals on every page are
 * written in it, and a change has to reach all of them at once.
 */
export const AccountCurrencyProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const [currency, setCurrency] = useState(DEFAULT_CURRENCY)
  useEffect(() => {
    let cancelled = false
    fetchBusiness()
      .then((business) => {
        if (!cancelled) {
          setCurrency(business.currency)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  const value = useMemo(() => ({ currency, setCurrency }), [currency])
  return <AccountCurrencyContext value={value}>{children}</AccountCurrencyContext>
}

export const useAccountCurrency = (): AccountCurrency => {
  const context = useContext(AccountCurrencyContext)
  if (!context) {
    throw new Error('useAccountCurrency must be used within an AccountCurrencyProvider')
  }
  return context
}
