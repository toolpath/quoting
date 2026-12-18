import { Card } from '@toolpath/ui'
import type { FC, ReactNode } from 'react'

/**
 * The sign-in shell: a centred card on the Portal's background.
 *
 * Unbranded, deliberately. This app is meant to be a shop's own quoting tool, and a Toolpath
 * wordmark over the sign-in would tell their customer whose software they bought.
 */
export const SignInShell: FC<{ children: ReactNode }> = ({ children }) => (
  <main className="grid min-h-screen place-items-center bg-gray-50 p-6 dark:bg-zinc-950">
    <div className="w-full max-w-md">
      <Card className="p-8 shadow-sm">{children}</Card>
    </div>
  </main>
)
