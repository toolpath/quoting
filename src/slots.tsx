import { createContext, useContext, type FC } from 'react'
import type { Workspace } from './session'

/**
 * What a deployment adds to the app's screens: the browser's half of `createQuotingServer`'s
 * options. The public entry (`main.tsx`) fills no slot; Toolpath's hosted app fills them with what
 * serving many businesses needs.
 */
export interface QuotingAppSlots {
  /** The payments section beneath the business form, for an app whose server has payouts. */
  BusinessPayments?: FC<BusinessPaymentsProps>
  /** Signing a visitor in with a Toolpath key they paste, for an app whose server takes one. */
  keySignIn?: KeySignIn
}

/**
 * A sign-in by pasted key: the page that takes the key, and how every request then sends it.
 * Toolpath's hosted app's alone, until its sign-in is Portal's alone.
 */
export interface KeySignIn {
  /** The page a visitor with no session sees: it signs them in, then says so with `onSignedIn`. */
  Page: FC<KeySignInPageProps>
  /** Sends a data request, with the key signed in where there is one. */
  fetch: (path: string, init: RequestInit) => Promise<Response>
  /** Hear that the key a signed-in browser uses stopped working. Returns the way to stop. */
  onRejected: (listener: (message: string) => void) => () => void
  /** Drops any key this browser kept: the server has an organization of its own to serve. */
  forget: () => void
}

/** What the app gives the key sign-in page. */
export interface KeySignInPageProps {
  /** Why the key in use stopped working, or null. */
  error: string | null
  /** The key opened `workspace`: the app opens it. */
  onSignedIn: (workspace: Workspace) => void
}

/** What the business form gives its payments section. */
export interface BusinessPaymentsProps {
  /** The business's `payouts`, as the server's payouts report it. */
  status: unknown
  /** The form is saving: hold anything that would change the account meanwhile. */
  busy: boolean
  /** Something changed the account: read the business again. */
  onChanged: () => void
}

const SlotsContext = createContext<QuotingAppSlots>({})

export const SlotsProvider = SlotsContext.Provider

/** The slots this app was started with. */
export const useSlots = (): QuotingAppSlots => useContext(SlotsContext)
