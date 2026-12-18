import { Hono } from 'hono'
import { routePath } from 'hono/route'
import { secureHeaders } from 'hono/secure-headers'
import { installAuth } from './auth'
import { checkProvider } from './auth/oidc'
import type { QuotingAuth } from './auth/setup'
import { config } from './config'
import { checkArtifactSecret } from './lib/artifact-urls'
import { installPayments } from './lib/stripe'
import { consoleLogger, failure, installLogger, log } from './log'
import type { QuotingServerOptions } from './options'
import { registerAccount } from './routes/account'
import { registerAuth } from './routes/auth'
import { registerArtifacts } from './routes/artifacts'
import { registerPay } from './routes/pay'
import { registerProfiles } from './routes/profiles'
import { registerProcesses } from './routes/processes'
import { registerExplicitToolLibraries } from './routes/explicit-tool-libraries'
import { registerTags } from './routes/tags'
import { registerPurchaseOrders } from './routes/purchase-orders'
import { registerQuotes } from './routes/quotes'
import { registerQuoteFiles } from './routes/quote-files'
import { registerRefunds } from './routes/refunds'
import { registerTemplates } from './routes/templates'
import { registerQuoteExports } from './routes/quote-exports'
import { registerPartFlags } from './routes/part-flags'
import { registerDfm } from './routes/dfm'
import { registerPartEvents } from './routes/part-events'
import { registerPlans } from './routes/plans'
import { registerAssemblies } from './routes/assemblies'
import { registerOffers } from './routes/offers'
import { registerDebug } from './routes/debug'
import { registerImports } from './routes/imports'
import { registerPlaybackArtifacts } from './routes/playback-artifacts'
import { registerSession, sessionDepsOf, type SessionDeps } from './routes/session'

/**
 * The routes that say who is signed in, and with OIDC the sign-in itself. The provider is checked
 * at startup, so a wrong issuer shows in the log before anybody signs in.
 */
const registerSignIn = (app: Hono, auth: QuotingAuth, sessionDeps: SessionDeps): void => {
  registerSession(app, auth, sessionDeps)
  const admission = auth.access.admission(auth.signIn)
  if (auth.signIn.kind === 'oidc' && admission) {
    registerAuth(app, auth.signIn.oidc, admission)
    void checkProvider(auth.signIn.oidc)
  }
}

/**
 * Builds the quoting server: its options say how people sign in and which workspace they work
 * in, and it does the rest. The app's own entry point (`server/index.ts`) passes `optionsFromEnv()`.
 *
 * One server per process: sign-in, the logger and payments are set up for the process
 * (`installAuth`, `installLogger`, `installPayments`), so a second server replaces the first's.
 * `sessionDeps` replaces what the session routes reach outside themselves: tests only.
 */
export const createQuotingServer = (
  options: QuotingServerOptions,
  sessionDeps: SessionDeps = sessionDepsOf(options.auth.access),
) => {
  // First: setting up sign-in already logs.
  installLogger(options.logger ?? consoleLogger())
  installAuth(options.auth)
  // Before the routes: a Stripe webhook exists only with its signing secret.
  installPayments(options.payments ?? null, options.auth.access)
  const app = new Hono()

  app.use('*', secureHeaders())
  app.get('/api/health', (c) => c.text('ok'))
  registerSignIn(app, options.auth, sessionDeps)
  registerQuotes(app)
  registerProfiles(app)
  registerProcesses(app)
  registerExplicitToolLibraries(app)
  registerTags(app)
  registerAccount(app)
  options.auth.access.registerRoutes?.(app)
  // The customer's side: reached by a payment link rather than a key, so it is not behind one.
  registerPay(app)
  // An app that pays many businesses: the routes for their accounts come with its payouts.
  options.payments?.payouts?.registerRoutes(app)
  // The filesystem store serves its artifacts through this app over a signed token; the S3 store
  // hands the viewer presigned S3 URLs instead and never uses this route, so it is registered only
  // for the driver that needs it.
  if (config.storage.driver === 'fs') {
    checkArtifactSecret()
    registerArtifacts(app)
  }
  registerTemplates(app)
  registerQuoteExports(app)
  registerPartFlags(app)
  registerDfm(app)
  registerPlans(app)
  registerAssemblies(app)
  registerOffers(app)
  registerDebug(app)
  registerPlaybackArtifacts(app)
  registerPartEvents(app)
  registerRefunds(app)
  registerPurchaseOrders(app)
  registerQuoteFiles(app)
  registerImports(app)
  app.notFound((c) => c.json({ error: 'not_found', message: 'Route not found.' }, 404))
  /*
    Anything a route did not expect, as JSON.

    Hono's own handler answers `Internal Server Error` as plain text, which the browser cannot
    read a message out of — every unhandled failure arrived there as the same blank "Something
    went wrong". The sentence is fixed rather than the thrown one: a database error message is
    for the log, not for a page a customer's supplier is looking at.
  */
  app.onError((error, c) => {
    // The route as registered, not the path: a pay link's or artifact's path carries its token.
    log.error('A request failed unexpectedly', {
      method: c.req.method,
      route: routePath(c),
      ...failure(error),
    })
    return c.json(
      { error: 'server_error', message: 'Something went wrong at our end. Try again.' },
      500,
    )
  })

  return app
}
