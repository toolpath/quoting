import { Button, Toast } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { Loading } from './common/loading'
import { NotFoundPage } from './common/page-error'
import { SignInShell } from './common/sign-in-shell'
import { StatusPage } from './common/status-page'
import { AccountCurrencyProvider } from './account/currency-context'
import { ImportPage } from './import/import-page'
import { failed } from './common/toast-message'
import { DocsLink } from './docs/docs-link'
import { TopBar, type Account } from './common/top-bar'
import { ProviderSignIn } from './provider-sign-in'
import { SettingsPage } from './profiles/settings-page'
import { Dashboard } from './quotes/dashboard'
import { QuoteDetail } from './quotes/quote-detail'
import {
  goToSignIn,
  onSessionEnded,
  resetSessionProbe,
  signInFailureOf,
  signOutOfSession,
  startSessionProbe,
  type Workspace,
  type SessionAuth,
  type SessionUser,
  type UnavailableCause,
} from './session'
import { useSlots } from './slots'

/**
 * `loading` is the state every visit opens in, while the server is asked how it starts. It is a
 * frame or two on the ordinary path — the probe it waits on was started before React mounted — so
 * no sign-in appears and then gets taken away.
 *
 * `misconfigured` is a configured key not working, which no one using the app can do anything
 * about. `provider-sign-in` is signing in through the shop's own provider when it did not happen on
 * its own: after a failed sign-in, or after signing out. `key-sign-in` is a server that takes
 * pasted keys (`QuotingAppSlots.keySignIn`), with why the last key stopped working.
 */
type Session =
  | { state: 'loading' }
  | { state: 'key-sign-in'; error: string | null }
  | {
      state: 'provider-sign-in'
      loginUrl: string
      providerName: string | null
      message: string
      failed: boolean
      /** Signing in asks Portal for an admin's approval again. */
      consent: boolean
    }
  | { state: 'unavailable'; cause: UnavailableCause; message: string }
  | { state: 'misconfigured'; message: string }
  | { state: 'wrong-address'; message: string }
  | { state: 'signed-in'; workspace: Workspace; auth: SessionAuth; user: SessionUser | null }

const SIGNED_OUT = 'You are signed out.'

/** A server that takes pasted keys, reached by an app started without the page that takes one. */
const NO_SIGN_IN =
  'This server signs people in with a pasted Toolpath key, and this app has no page for one. Set TOOLPATH_API_KEY and restart.'

/** How soon a data request's 401 may send the app to check its session again. */
const SESSION_RECHECK_MS = 60_000

export const App: FC = () => {
  const [session, setSession] = useState<Session>({ state: 'loading' })
  const location = useLocation()
  const navigate = useNavigate()
  const toasts = Toast.useToastManager()
  const { keySignIn } = useSlots()
  const here = `${location.pathname}${location.search}`

  // The session as the listeners below last saw it, without making them re-subscribe.
  const current = useRef(session)
  const lastSessionCheck = useRef(0)
  useEffect(() => {
    current.current = session
  }, [session])

  useEffect(() => {
    if (session.state !== 'loading') {
      return
    }
    let cancelled = false

    const open = async () => {
      const loaded = await startSessionProbe()
      if (cancelled) {
        return
      }
      const failure = signInFailureOf(location.search)
      if (failure !== null) {
        // Read once: the reason leaves the address, so a reload does not say it again.
        const rest = new URLSearchParams(location.search)
        rest.delete('sign_in')
        void navigate({ search: rest.size > 0 ? `?${rest}` : '' }, { replace: true })
      }
      if (loaded.outcome === 'signed-in') {
        // The server brought its own organization, so nothing here belongs to the person
        // visiting: a key left in this browser from before is dropped rather than kept as a
        // secret nothing will ever use.
        keySignIn?.forget()
        setSession({
          state: 'signed-in',
          workspace: loaded.workspace,
          auth: loaded.auth,
          user: loaded.user,
        })
        return
      }
      if (loaded.outcome === 'sign-in-required') {
        if (failure?.canRetry === false) {
          // Signing in again would only come back to this: the provider remembers the person.
          setSession({ state: 'misconfigured', message: failure.message })
          return
        }
        if (failure !== null) {
          setSession({
            state: 'provider-sign-in',
            loginUrl: loaded.loginUrl,
            providerName: loaded.providerName,
            message: failure.message,
            failed: true,
            consent: failure.askConsent,
          })
          return
        }
        // The page stays on the loading mark while the browser leaves for the provider.
        goToSignIn(loaded.loginUrl, here)
        return
      }
      if (loaded.outcome === 'misconfigured') {
        setSession({ state: 'misconfigured', message: loaded.message })
        return
      }
      if (loaded.outcome === 'wrong-address') {
        setSession({ state: 'wrong-address', message: loaded.message })
        return
      }
      if (loaded.outcome === 'unavailable') {
        setSession({ state: 'unavailable', cause: loaded.cause, message: loaded.message })
        return
      }
      setSession({ state: 'key-sign-in', error: null })
    }

    void open()
    return () => {
      cancelled = true
    }
    // Runs for the initial `loading` state and again whenever a retry returns to it; where the
    // browser is matters only then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.state])

  // A data request found the key in use no longer works: back to its sign-in, saying why.
  useEffect(
    () => keySignIn?.onRejected((error) => setSession({ state: 'key-sign-in', error })),
    [keySignIn],
  )

  // A data request found the provider sign-in ended: ask the server again, which sends the browser
  // to sign in and back to this page.
  useEffect(
    () =>
      onSessionEnded(() => {
        const now = current.current
        // Once a minute at most: should a page's 401 not be the session ending (the server still
        // answering signed-in), the app does not reload it over and over.
        const recently = Date.now() - lastSessionCheck.current < SESSION_RECHECK_MS
        if (now.state === 'signed-in' && now.auth.kind === 'oidc' && !recently) {
          lastSessionCheck.current = Date.now()
          resetSessionProbe()
          setSession({ state: 'loading' })
        }
      }),
    [],
  )

  const signOutOfProvider = async (auth: Extract<SessionAuth, { kind: 'oidc' }>) => {
    if (!(await signOutOfSession(auth.logoutUrl))) {
      toasts.add(failed('Not signed out', 'Could not reach the server. Try again.'))
      return
    }
    resetSessionProbe()
    setSession({
      state: 'provider-sign-in',
      loginUrl: auth.loginUrl,
      providerName: auth.providerName,
      message: SIGNED_OUT,
      failed: false,
      consent: false,
    })
  }

  /*
    No shell: there is nothing to read yet and nothing to do, so a card holding one word of text
    was a box drawn round an absence. The mark tracing itself is the Toolpath frontend's answer to
    the same moment, and it says the app is working without asking anybody to read anything.
  */
  if (session.state === 'loading') {
    return (
      <main data-testid="session-loading">
        <Loading extent="page" />
      </main>
    )
  }

  if (session.state === 'misconfigured') {
    return (
      <SignInShell>
        <h1 className="text-lg font-bold text-gray-600 dark:text-zinc-50">Not configured</h1>
        <p role="alert" className="mt-2 text-sm text-danger" data-testid="misconfigured">
          {session.message}
        </p>
      </SignInShell>
    )
  }

  if (session.state === 'wrong-address') {
    return (
      <SignInShell>
        <h1 className="text-lg font-bold text-gray-600 dark:text-zinc-50">Wrong address</h1>
        <p role="alert" className="mt-2 text-sm text-danger" data-testid="wrong-address">
          {session.message} <DocsLink place="troubleshooting#open-access-address" />
        </p>
      </SignInShell>
    )
  }

  if (session.state === 'provider-sign-in') {
    return (
      <SignInShell>
        <ProviderSignIn
          providerName={session.providerName}
          message={session.message}
          failed={session.failed}
          onSignIn={() => goToSignIn(session.loginUrl, here, { consent: session.consent })}
        />
      </SignInShell>
    )
  }

  if (session.state === 'key-sign-in') {
    return keySignIn ? (
      <keySignIn.Page
        error={session.error}
        onSignedIn={(workspace) =>
          setSession({ state: 'signed-in', workspace, auth: { kind: 'api-key' }, user: null })
        }
      />
    ) : (
      <SignInShell>
        <h1 className="text-lg font-bold text-gray-600 dark:text-zinc-50">Not configured</h1>
        <p role="alert" className="mt-2 text-sm text-danger" data-testid="misconfigured">
          {NO_SIGN_IN}
        </p>
      </SignInShell>
    )
  }

  /*
    Not in the `Shell` card the other states use: nothing here is a form to fill in, and a card
    sized for one made a whole-app outage look like a footnote. The Portal's status page is what
    that app shows when it cannot go on, and this is the same situation.
  */
  if (session.state === 'unavailable') {
    return (
      <StatusPage>
        <StatusPage.Title>
          {session.cause === 'toolpath'
            ? 'Toolpath is unreachable'
            : 'The app’s server is unavailable'}
        </StatusPage.Title>
        <StatusPage.Message>
          <span role="alert">{session.message}</span>{' '}
          <DocsLink
            place={
              session.cause === 'toolpath'
                ? 'troubleshooting#toolpath-unreachable'
                : 'troubleshooting#server-unavailable'
            }
          />
        </StatusPage.Message>
        <StatusPage.Buttons>
          <Button
            variant="success"
            onClick={() => {
              resetSessionProbe()
              setSession({ state: 'loading' })
            }}
          >
            Try again
          </Button>
        </StatusPage.Buttons>
      </StatusPage>
    )
  }

  const { auth, user } = session
  return (
    <SignedIn
      {...(auth.kind === 'oidc'
        ? { account: { user, onSignOut: () => void signOutOfProvider(auth) } }
        : {})}
    />
  )
}

/**
 * The app proper, once the browser works in a workspace.
 *
 * One bar across the top of every page, then the page. The bar is unbranded — this is a shop's
 * quoting tool, and Toolpath is where the key came from, not a name to put on every screen — and
 * it holds what belongs to the app rather than to any one page: where you are, the quotes and
 * Settings, and the theme.
 */
const SignedIn: FC<{ account?: Account }> = ({ account }) => (
  /*
    `h-screen overflow-hidden`: the window is the whole app and the document never scrolls. The
    bar takes its height and the page takes the rest, and each page scrolls whatever part of itself
    should — the dashboard its list, the part page its table — which is the only way a docked panel
    can stay docked. Letting this scroll instead takes the side panel and the model up with it,
    which is exactly what it looked like.
  */
  <AccountCurrencyProvider>
    <main className="flex h-screen flex-col overflow-hidden bg-gray-50 print:h-auto print:overflow-visible print:bg-white dark:bg-zinc-950">
      <TopBar {...(account === undefined ? {} : { account })} />
      <div className="min-h-0 flex-1 print:min-h-0 print:flex-none">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/settings/:kind?" element={<SettingsPage />} />
          {/* Customers and the account's settings were pages of their own; old links land on their Settings pages. */}
          <Route path="/customers" element={<Navigate to="/settings/customers" replace />} />
          <Route path="/account" element={<Navigate to="/settings/account" replace />} />
          <Route path="/quotes/:id" element={<QuoteDetail />} />
          {/* The same page throughout: the side panel stays put and the right pane changes. */}
          <Route path="/quotes/:id/assemblies/:assemblyId" element={<QuoteDetail />} />
          <Route path="/quotes/:id/assemblies/:assemblyId/:tab" element={<QuoteDetail />} />
          {/* A part's page before assemblies: taken on to its assembly's (`resolvePartRoute`). */}
          <Route path="/quotes/:id/parts/:partId" element={<QuoteDetail />} />
          <Route path="/quotes/:id/parts/:partId/:tab" element={<QuoteDetail />} />
          <Route path="/quotes/:id/quote" element={<QuoteDetail />} />
          <Route path="/quotes/:id/invoice" element={<QuoteDetail />} />
          <Route path="/quotes/:id/purchase-order" element={<QuoteDetail />} />
          {/* Files sent from outside without a key, claimed into a new quote. */}
          <Route path="/import/:id" element={<ImportPage />} />
          {/*
        Any other path is a mistyped or stale link. Said plainly rather than answered with the
        dashboard, which showed somebody a working page at an address that does not exist and
        left them to work out that it was not the one they asked for.
      */}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </div>
    </main>
  </AccountCurrencyProvider>
)
