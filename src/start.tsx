import { Dialog, Toast } from '@toolpath/ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { App } from './app'
import { AnnouncerProvider } from './common/announcer'
import { TourProvider } from './common/tours'
import { UnitsProvider } from './common/units-context'
import { ViewerPrefsProvider } from './common/viewer-prefs-context'
import { PayPage } from './pay/pay-page'
import { sendRequestsWith, startSessionProbe } from './session'
import { SlotsProvider, type QuotingAppSlots } from './slots'
import './styles.css'

/**
 * Starts the quoting app in the page, with what this deployment adds to its screens. The public
 * entry (`main.tsx`) starts it with none; Toolpath's hosted app starts it with its own.
 */
export const startQuotingApp = (slots: QuotingAppSlots = {}): void => {
  /** The one address a customer opens. Everything else is the shop's, behind a key. */
  const isPayPage = window.location.pathname.startsWith('/pay/')

  // Ahead of anything React does, so the one request every visit makes is in flight while the app
  // mounts rather than after it. See `startSessionProbe`. Not on the payment page, which has no
  // session to open and is read by somebody with no key to check.
  if (!isPayPage) {
    void startSessionProbe()
  }

  if (slots.keySignIn) {
    sendRequestsWith(slots.keySignIn.fetch)
  }

  const container = document.getElementById('root')

  if (!container) {
    throw new Error('Missing #root element in index.html.')
  }

  createRoot(container).render(
    <StrictMode>
      <SlotsProvider value={slots}>
        {/*
          Toasts outside dialogs, and the list mounted beside the provider rather than inside the
          tree that raises them: a toast confirming a deletion has to outlive the dialog and the
          modal that asked for it, and it can only do that from above both. The nesting is the
          Toolpath frontend's own.
        */}
        <Toast.Provider>
          <Toast.List />
          <Dialog.Provider>
            {/*
              A browser router rather than a hash one: the server falls every non-`/api` path back
              to `index.html`, so a quote's URL can be opened, bookmarked, and shared as itself.
            */}
            <BrowserRouter>
              <UnitsProvider>
                <ViewerPrefsProvider>
                  {/*
                    The payment page sits outside the app rather than inside it: the app gates every
                    route on a signed-in session, and the customer this page is for has none.
                  */}
                  <AnnouncerProvider>
                    {/* The page's tour, offered by the page on screen and started from Help. */}
                    <TourProvider>
                      <Routes>
                        <Route path="/pay/:token" element={<PayPage />} />
                        <Route path="*" element={<App />} />
                      </Routes>
                    </TourProvider>
                  </AnnouncerProvider>
                </ViewerPrefsProvider>
              </UnitsProvider>
            </BrowserRouter>
          </Dialog.Provider>
        </Toast.Provider>
      </SlotsProvider>
    </StrictMode>,
  )
}
