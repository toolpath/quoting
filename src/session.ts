import { isObject } from './common/is-record'

export interface Workspace {
  id: string
  keyStart: string
  createdAt: string
}

/**
 * Whether the app serves one organization the server was configured with, or many, where each
 * visitor's sign-in names their own.
 */
export type SessionMode = 'single-tenant' | 'multi-tenant'

/** How this browser signs in and out, as the server says. */
export type SessionAuth =
  | { kind: 'api-key' }
  | { kind: 'none' }
  | { kind: 'oidc'; loginUrl: string; logoutUrl: string; providerName: string | null }

/** Who is signed in through the shop's own provider. */
export interface SessionUser {
  email: string | null
  name: string | null
}

/**
 * What the server says about this visit before anything has been typed.
 *
 * `signed-in` here means the server is configured with its own key, and the visitor either needs
 * no sign-in or has signed in through the shop's provider (`user`). `sign-in-required` is that
 * provider's sign-in still to do. `anonymous` is a server that takes pasted keys, before one is.
 * `misconfigured` is the app set up so it cannot serve — its configured key not working, or its
 * database holding more than its one organization — an operator's problem, with no form to fall
 * back to, so it is kept apart from a visitor's key being rejected. `wrong-address` is a visit to
 * an app with no sign-in at an address it does not serve: opening it at its own is the way in.
 */
export type LoadResult =
  | {
      outcome: 'signed-in'
      workspace: Workspace
      mode: SessionMode
      auth: SessionAuth
      user: SessionUser | null
    }
  | { outcome: 'sign-in-required'; loginUrl: string; providerName: string | null }
  | { outcome: 'anonymous' }
  | { outcome: 'unavailable'; cause: UnavailableCause; message: string }
  | { outcome: 'misconfigured'; message: string }
  | { outcome: 'wrong-address'; message: string }

/**
 * Which side could not answer: `toolpath`, the server saying it could not reach Toolpath
 * (`verification_unavailable`), or `server`, this app's own server or database — an error it
 * answered, an answer that is no JSON (a proxy's), or none at all.
 */
export type UnavailableCause = 'toolpath' | 'server'

/** The session errors only whoever runs the app can fix: each one's message says how. */
const OPERATOR_FAULTS: ReadonlySet<unknown> = new Set([
  'configured_key_rejected',
  'several_workspaces',
])

const isOperatorFault = (body: unknown): boolean => OPERATOR_FAULTS.has(errorOf(body))

/** The error code the server answers with when it could not reach Toolpath to check the key. */
const TOOLPATH_UNREACHABLE = 'verification_unavailable'

/** What a visitor is told when the server could not be reached. */
export const UNAVAILABLE = 'Could not reach the server. Check your connection and try again.'

const sessionEndedListeners = new Set<() => void>()

/**
 * Hear that a data request found no signed-in session: the browser's sign-in through the shop's
 * provider ended or was signed out elsewhere. Returns the way to stop.
 */
export const onSessionEnded = (listener: () => void): (() => void) => {
  sessionEndedListeners.add(listener)
  return () => {
    sessionEndedListeners.delete(listener)
  }
}

/** The `error` code of an error answer, or undefined where it gave none. */
export const errorOf = (body: unknown): unknown => (isObject(body) ? body.error : undefined)

/**
 * A request to this app's API with the browser's own credentials: the session cookie, where it
 * signed in through the shop's provider. A 401 `unauthorized` is that session having ended
 * ({@link onSessionEnded}).
 */
export const sessionFetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
  const response = await fetch(path, init)
  if (response.status !== 401) {
    return response
  }
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null)
  if (errorOf(body) === 'unauthorized') {
    sessionEndedListeners.forEach((listener) => listener())
  }
  return response
}

type RequestSender = (path: string, init: RequestInit) => Promise<Response>

let sendRequest: RequestSender = sessionFetch

/**
 * Send every data request with `send` from now on, in place of {@link sessionFetch}: how an app
 * started with a key sign-in (`QuotingAppSlots.keySignIn`) sends its key.
 */
export const sendRequestsWith = (send: RequestSender): void => {
  sendRequest = send
}

/** A request to this app's API: every data request goes through here. */
export const appFetch = (path: string, init: RequestInit = {}): Promise<Response> =>
  sendRequest(path, init)

let probe: Promise<LoadResult> | null = null

/**
 * Start the probe, or hand back the one already in flight.
 *
 * Called from `main.tsx` before React is even imported, so the request overlaps mounting and
 * first render rather than waiting behind them. The ordinary unset-key visit therefore pays no
 * added wall-clock for a question that is answered locally in a millisecond; by the time the app
 * asks, the answer is usually already there.
 */
export const startSessionProbe = (): Promise<LoadResult> => (probe ??= loadSession())

/** Drop the memo so the next {@link startSessionProbe} asks again — the retry after an outage. */
export const resetSessionProbe = (): void => {
  probe = null
}

/** The server's own sentence in an error answer, or {@link UNAVAILABLE} where it gave none. */
export const messageFrom = (body: unknown): string => {
  const message = isObject(body) ? body.message : undefined
  return typeof message === 'string' ? message : UNAVAILABLE
}

/**
 * Ask the server how this visit starts, before showing anything.
 *
 * The server answers with its organization, or where to sign in through the shop's provider, or
 * — where it takes pasted keys — `anonymous`, at no cost to it. Only the server knows which, and
 * guessing it in the browser would mean showing one sign-in and then taking it away.
 *
 * {@link startSessionProbe} is what keeps the question cheap.
 */
export const loadSession = async (): Promise<LoadResult> => {
  let response: Response
  try {
    response = await fetch('/api/session')
  } catch (_error) {
    return { outcome: 'unavailable', cause: 'server', message: UNAVAILABLE }
  }

  const body: unknown = await response.json().catch(() => null)
  if (response.ok) {
    const { workspace, mode, auth, user } = (body ?? {}) as {
      workspace?: Workspace
      mode?: SessionMode
      auth?: SessionAuth
      user?: SessionUser
    }
    return workspace && mode
      ? {
          outcome: 'signed-in',
          workspace,
          mode,
          auth: auth ?? { kind: 'none' },
          user: user ?? null,
        }
      : { outcome: 'anonymous' }
  }
  const { loginUrl, providerName } = (body ?? {}) as { loginUrl?: unknown; providerName?: unknown }
  if (response.status === 401 && typeof loginUrl === 'string') {
    return {
      outcome: 'sign-in-required',
      loginUrl,
      providerName: typeof providerName === 'string' ? providerName : null,
    }
  }
  if (errorOf(body) === 'wrong_address') {
    return { outcome: 'wrong-address', message: messageFrom(body) }
  }
  return isOperatorFault(body)
    ? { outcome: 'misconfigured', message: messageFrom(body) }
    : {
        outcome: 'unavailable',
        cause: errorOf(body) === TOOLPATH_UNREACHABLE ? 'toolpath' : 'server',
        message: messageFrom(body),
      }
}

/** How a sign-in is asked for. `consent`: the provider asks for the person's approval again. */
export interface SignInRequest {
  consent?: boolean
}

/** Where to send the browser to sign in through the shop's provider, coming back to `returnTo`. */
export const loginHref = (
  loginUrl: string,
  returnTo: string,
  { consent = false }: SignInRequest = {},
): string =>
  `${loginUrl}?${new URLSearchParams({ returnTo, ...(consent ? { consent: '1' } : {}) })}`

/** Off to the shop's provider, to come back to `returnTo` in this app. */
export const goToSignIn = (loginUrl: string, returnTo: string, request?: SignInRequest): void => {
  window.location.assign(loginHref(loginUrl, returnTo, request))
}

/** Why a sign-in through the shop's provider came back without signing in, and what to do now. */
export interface SignInNotice {
  message: string
  /** False when signing in again cannot help: the app itself is set up wrong. */
  canRetry: boolean
  /**
   * True when only an admin's approval at Portal helps: it grants the team's Toolpath key. Signing
   * in again then asks Portal for that approval.
   */
  askConsent: boolean
}

/** Why a sign-in through the shop's provider came back without signing in (`/?sign_in=…`). */
const SIGN_IN_FAILURES: Record<string, string> = {
  denied: 'The sign-in was cancelled.',
  expired: 'The sign-in took too long or was started in another browser. Try again.',
  refused: 'The sign-in could not be checked. Try again.',
  not_allowed:
    'This account may not use this app. Sign in with another account, or ask whoever runs the app to let it in.',
  unavailable: 'The sign-in service could not be reached. Try again in a moment.',
  busy: 'Too many sign-ins from here. Try again in a few minutes.',
  admin_needed: 'An admin of your team needs to sign in to set up Quoting.',
}

/** Why a sign-in failed where signing in again cannot help: the app itself is set up wrong. */
const SET_UP_WRONG: Record<string, string> = {
  misconfigured:
    'The API key this app is configured with does not work. Set a working TOOLPATH_API_KEY and restart.',
  set_up_wrong:
    'The app is set up wrong, so nobody can sign in. Whoever runs it can find why in its logs.',
}

/**
 * The reason a sign-in failed, read from the address the server sent the browser back to, or null
 * when it did not come back from one. An unknown reason still reads as a failed sign-in.
 */
export const signInFailureOf = (search: string): SignInNotice | null => {
  const reason = new URLSearchParams(search).get('sign_in')
  if (reason === null) {
    return null
  }
  const setUpWrong = SET_UP_WRONG[reason]
  if (setUpWrong) {
    return { message: setUpWrong, canRetry: false, askConsent: false }
  }
  return {
    message: SIGN_IN_FAILURES[reason] ?? 'The sign-in did not finish. Try again.',
    canRetry: true,
    askConsent: reason === 'admin_needed',
  }
}

/** End this browser's sign-in through the shop's provider. False when the server did not. */
export const signOutOfSession = async (logoutUrl: string): Promise<boolean> => {
  try {
    return (await fetch(logoutUrl, { method: 'POST' })).ok
  } catch (_error) {
    return false
  }
}
