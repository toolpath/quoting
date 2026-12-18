import { Button } from '@toolpath/ui'
import type { FC } from 'react'

/**
 * Signing in through the shop's own provider, where it did not happen on its own: the sign-in came
 * back failed, or the person signed out. It never starts by itself here, so a refusal is read and
 * not answered with the same refusal again, and signing out does not sign straight back in.
 */
export const ProviderSignIn: FC<{
  providerName: string | null
  message: string
  failed: boolean
  onSignIn: () => void
}> = ({ providerName, message, failed, onSignIn }) => (
  <>
    <h1 className="text-lg font-bold text-gray-600 dark:text-zinc-50">Toolpath Quoting</h1>
    <p
      role={failed ? 'alert' : undefined}
      className={`mt-2 text-sm ${failed ? 'text-danger' : 'text-gray dark:text-zinc-300'}`}
      data-testid="provider-sign-in-message"
    >
      {message}
    </p>
    <Button variant="success" className="mt-6 w-full" onClick={onSignIn}>
      {providerName ? `Sign in with ${providerName}` : 'Sign in'}
    </Button>
  </>
)
