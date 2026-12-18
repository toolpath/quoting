import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../test/helpers/ui-matchers'
import { TourProvider } from './common/tours'
import { docsUrl } from './docs/docs-links'
import type * as SessionModule from './session'
import type { KeySignInPageProps, QuotingAppSlots } from './slots'

const mocks = vi.hoisted(() => ({
  startSessionProbe: vi.fn(),
  goToSignIn: vi.fn(),
  signOutOfSession: vi.fn(),
}))
vi.mock('./session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  startSessionProbe: mocks.startSessionProbe,
  goToSignIn: mocks.goToSignIn,
  signOutOfSession: mocks.signOutOfSession,
}))
// The pages behind sign-in are not what this tests.
vi.mock('./quotes/dashboard', () => ({ Dashboard: () => <p>The dashboard</p> }))
vi.mock('./quotes/quote-detail', () => ({ QuoteDetail: () => <p>A quote</p> }))
vi.mock('./account/currency-context', () => ({
  AccountCurrencyProvider: ({ children }: { children: ReactNode }) => children,
}))

const { App } = await import('./app')
const { appFetch } = await import('./session')
const { SlotsProvider } = await import('./slots')

const WORKSPACE = {
  id: 'workspace-1',
  keyStart: 'tp_a1b2c3d',
  createdAt: '2026-01-01T00:00:00.000Z',
}
const OIDC = {
  kind: 'oidc',
  loginUrl: '/api/auth/login',
  logoutUrl: '/api/auth/logout',
  providerName: 'Toolpath',
} as const

const signedIn = {
  outcome: 'signed-in',
  workspace: WORKSPACE,
  mode: 'single-tenant',
  auth: OIDC,
  user: { email: 'dana@acme.test', name: 'Dana' },
} as const

const signInRequired = {
  outcome: 'sign-in-required',
  loginUrl: '/api/auth/login',
  providerName: 'Toolpath',
} as const

/** Where the router is, written out so a test can read it. */
const Where = () => {
  const { pathname, search } = useLocation()
  return <output data-testid="where">{`${pathname}${search}`}</output>
}

const renderAt = (path: string, slots: QuotingAppSlots = {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <SlotsProvider value={slots}>
        <Toast.Provider>
          <Toast.List />
          <Dialog.Provider>
            <TourProvider>
              <App />
              <Where />
            </TourProvider>
          </Dialog.Provider>
        </Toast.Provider>
      </SlotsProvider>
    </MemoryRouter>,
  )

beforeEach(() => {
  mocks.startSessionProbe.mockReset()
  mocks.goToSignIn.mockReset()
  mocks.signOutOfSession.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('App, signing in through the shop’s provider', () => {
  it('sends a visitor who has not signed in to the provider, to come back to the same page', async () => {
    mocks.startSessionProbe.mockResolvedValue(signInRequired)

    renderAt('/quotes/q1?tab=parts')

    await vi.waitFor(() =>
      expect(mocks.goToSignIn).toHaveBeenCalledWith('/api/auth/login', '/quotes/q1?tab=parts'),
    )
    expect(screen.getByTestId('session-loading')).toBeInTheDocument()
  })

  it('says why a sign-in failed instead of starting another, and takes the reason off the address', async () => {
    mocks.startSessionProbe.mockResolvedValue(signInRequired)

    renderAt('/?sign_in=not_allowed')

    expect(await screen.findByRole('alert')).toHaveTextContent(/may not use this app/)
    expect(mocks.goToSignIn).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/))

    await userEvent.click(screen.getByRole('button', { name: 'Sign in with Toolpath' }))
    expect(mocks.goToSignIn).toHaveBeenCalledWith('/api/auth/login', '/', { consent: false })
  })

  it('asks for an admin where the team has not set quoting up, and asks Portal for approval again', async () => {
    mocks.startSessionProbe.mockResolvedValue(signInRequired)

    renderAt('/?sign_in=admin_needed')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'An admin of your team needs to sign in to set up Quoting.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Sign in with Toolpath' }))
    expect(mocks.goToSignIn).toHaveBeenCalledWith('/api/auth/login', '/', { consent: true })
  })

  it('names the app, and the provider on the button', async () => {
    mocks.startSessionProbe.mockResolvedValue(signInRequired)

    renderAt('/?sign_in=denied')

    expect(await screen.findByRole('heading', { name: 'Toolpath Quoting' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in with Toolpath' })).toBeInTheDocument()
  })

  it('says only "Sign in" when the provider has no name', async () => {
    mocks.startSessionProbe.mockResolvedValue({ ...signInRequired, providerName: null })

    renderAt('/?sign_in=denied')

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('offers no sign-in when the app itself is set up wrong, since another would fail the same', async () => {
    mocks.startSessionProbe.mockResolvedValue(signInRequired)

    renderAt('/?sign_in=misconfigured')

    expect(await screen.findByTestId('misconfigured')).toHaveTextContent(/TOOLPATH_API_KEY/)
    expect(screen.queryByRole('button', { name: /^Sign in/ })).not.toBeInTheDocument()
    expect(mocks.goToSignIn).not.toHaveBeenCalled()
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
  })

  it('opens the app for a signed-in browser, with a way to sign out', async () => {
    mocks.startSessionProbe.mockResolvedValue(signedIn)

    renderAt('/')

    expect(await screen.findByText('The dashboard')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('signs out, and stays signed out until asked to sign in', async () => {
    mocks.startSessionProbe.mockResolvedValue(signedIn)
    mocks.signOutOfSession.mockResolvedValue(true)
    renderAt('/')

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }))

    expect(mocks.signOutOfSession).toHaveBeenCalledWith('/api/auth/logout')
    expect(await screen.findByText('You are signed out.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in with Toolpath' })).toBeInTheDocument()
    expect(mocks.goToSignIn).not.toHaveBeenCalled()
  })

  it('stays signed in, saying so, when signing out did not reach the server', async () => {
    mocks.startSessionProbe.mockResolvedValue(signedIn)
    mocks.signOutOfSession.mockResolvedValue(false)
    renderAt('/')

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }))

    expect(await screen.findByText('Not signed out')).toBeInTheDocument()
    expect(screen.getByText('The dashboard')).toBeInTheDocument()
  })

  it('sends the browser to sign in again when a data request finds the session ended', async () => {
    mocks.startSessionProbe.mockResolvedValueOnce(signedIn).mockResolvedValue(signInRequired)
    renderAt('/quotes/q1')
    await screen.findByText('A quote')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'unauthorized', message: 'Sign in.' }), { status: 401 }),
    )

    await act(() => appFetch('/api/quotes/q1'))

    await vi.waitFor(() =>
      expect(mocks.goToSignIn).toHaveBeenCalledWith('/api/auth/login', '/quotes/q1'),
    )
  })

  it('checks the session again at most once a minute, so a stray 401 cannot reload the app over and over', async () => {
    mocks.startSessionProbe.mockResolvedValue(signedIn)
    renderAt('/')
    await screen.findByText('The dashboard')
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    )

    await act(() => appFetch('/api/quotes'))
    await screen.findByText('The dashboard')
    await act(() => appFetch('/api/quotes'))
    await screen.findByText('The dashboard')

    expect(mocks.startSessionProbe).toHaveBeenCalledTimes(2)
  })

  it('keeps the rest of the address when it takes the sign-in reason off', async () => {
    mocks.startSessionProbe.mockResolvedValue(signInRequired)

    renderAt('/?sign_in=denied&ref=email')

    await screen.findByRole('alert')
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/\?ref=email$/)
  })
})

describe('App, without sign-in', () => {
  it('shows no sign-out where there is nothing to sign out of', async () => {
    mocks.startSessionProbe.mockResolvedValue({ ...signedIn, auth: { kind: 'none' }, user: null })

    renderAt('/')

    expect(await screen.findByText('The dashboard')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })

  it('ignores a 401 from a data request: there is no session to end', async () => {
    mocks.startSessionProbe.mockResolvedValue({ ...signedIn, auth: { kind: 'none' }, user: null })
    renderAt('/')
    await screen.findByText('The dashboard')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    )

    await act(() => appFetch('/api/quotes'))

    expect(mocks.startSessionProbe).toHaveBeenCalledOnce()
    expect(screen.getByText('The dashboard')).toBeInTheDocument()
  })
})

describe('App, with a key sign-in', () => {
  /** A key sign-in whose page signs in at a click, and whose rejections a test sends. */
  const keySignIn = () => {
    const rejections = new Set<(message: string) => void>()
    const slot = {
      Page: ({ error, onSignedIn }: KeySignInPageProps) => (
        <button type="button" onClick={() => onSignedIn(WORKSPACE)}>
          Sign in with a key{error ? `: ${error}` : ''}
        </button>
      ),
      fetch: vi.fn(),
      onRejected: (listener: (message: string) => void) => {
        rejections.add(listener)
        return () => void rejections.delete(listener)
      },
      forget: vi.fn(),
    }
    const reject = (message: string) => rejections.forEach((listener) => listener(message))
    return { slot, reject }
  }

  it('opens its page where the server takes pasted keys, and the app once a key signs in', async () => {
    mocks.startSessionProbe.mockResolvedValue({ outcome: 'anonymous' })
    const { slot } = keySignIn()

    renderAt('/', { keySignIn: slot })
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a key' }))

    expect(await screen.findByText('The dashboard')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })

  it('goes back to its page, saying why, when the key in use stops working', async () => {
    mocks.startSessionProbe.mockResolvedValue({ outcome: 'anonymous' })
    const { slot, reject } = keySignIn()
    renderAt('/', { keySignIn: slot })
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in with a key' }))
    await screen.findByText('The dashboard')

    act(() => reject('The key was revoked.'))

    expect(
      await screen.findByRole('button', { name: 'Sign in with a key: The key was revoked.' }),
    ).toBeInTheDocument()
  })

  it('drops a key kept in this browser where the server brings its own organization', async () => {
    mocks.startSessionProbe.mockResolvedValue(signedIn)
    const { slot } = keySignIn()

    renderAt('/', { keySignIn: slot })

    expect(await screen.findByText('The dashboard')).toBeInTheDocument()
    expect(slot.forget).toHaveBeenCalledOnce()
  })

  it('says it cannot sign anybody in where the server takes pasted keys and it has no page for one', async () => {
    mocks.startSessionProbe.mockResolvedValue({ outcome: 'anonymous' })

    renderAt('/')

    expect(await screen.findByTestId('misconfigured')).toHaveTextContent(/TOOLPATH_API_KEY/)
  })
})

describe('App, when the session cannot be loaded', () => {
  it('says to open the app at its own address, with the way to read more, when it is at another', async () => {
    mocks.startSessionProbe.mockResolvedValue({
      outcome: 'wrong-address',
      message: 'Open the app at its own address: the one APP_URL names, or localhost.',
    })

    renderAt('/')

    expect(await screen.findByRole('heading', { name: 'Wrong address' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Open the app at its own address')
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#open-access-address'),
    )
  })

  it('names Toolpath where Toolpath could not be reached, and links what to do', async () => {
    mocks.startSessionProbe.mockResolvedValue({
      outcome: 'unavailable',
      cause: 'toolpath',
      message: 'Could not reach Toolpath. Try again in a moment.',
    })

    renderAt('/')

    expect(await screen.findByText('Toolpath is unreachable')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach Toolpath.')
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#toolpath-unreachable'),
    )
  })

  it('names the app’s own server where it, not Toolpath, is what failed', async () => {
    mocks.startSessionProbe.mockResolvedValue({
      outcome: 'unavailable',
      cause: 'server',
      message: 'Something went wrong at our end. Try again.',
    })

    renderAt('/')

    expect(await screen.findByText('The app’s server is unavailable')).toBeInTheDocument()
    expect(screen.queryByText('Toolpath is unreachable')).toBeNull()
    expect(screen.getByRole('link', { name: 'Learn more' })).toHaveAttribute(
      'href',
      docsUrl('troubleshooting#server-unavailable'),
    )
  })
})
