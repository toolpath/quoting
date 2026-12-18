import { noSignIn, type QuotingAuth } from './auth/setup'
import { singleWorkspace } from './auth/single-workspace'
import { config, oidcFromEnv, signInRequested } from './config'
import {
  stripePayments,
  type QuotingPayments,
  type StripeAccountOptions,
} from './lib/payment-setup'
import type { QuotingLogger } from './log'

/**
 * What a quoting server is built with. Each option is a seam: the one place a deployment differs.
 * See `server/auth/setup.ts` for how to build the sign-in options.
 */
export interface QuotingServerOptions {
  /** How people sign in, and which workspace they work in. */
  auth: QuotingAuth
  /** Where log lines go. Without one, they go to stdout and stderr as JSON (`consoleLogger`). */
  logger?: QuotingLogger
  /**
   * How quotes are paid for: `stripePayments` from `server/lib/payment-setup.ts`, with `payouts`
   * for an app that serves many businesses. Without it, the app takes no payments.
   */
  payments?: QuotingPayments | undefined
}

/**
 * The server's options, from the environment: what the app's own entry point (`server/index.ts`)
 * passes to `createQuotingServer`. A deployment set up in code builds its options itself instead.
 */
export const optionsFromEnv = (): QuotingServerOptions => ({
  auth: authFromEnv(),
  payments: paymentsFromEnv(),
})

/**
 * An app that serves the organization of `apiKey`. It must say how people sign in: such an app
 * once let in whoever reached it, so it now refuses to start until the operator chooses.
 */
const singleWorkspaceFromEnv = (apiKey: string): QuotingAuth => {
  const requested = signInRequested()
  if (!requested) {
    throw new Error(
      'TOOLPATH_API_KEY is set, so say how people sign in: set OIDC_ISSUER and the other OIDC_* settings, or QUOTING_OPEN_ACCESS=true (exactly "true") to let in whoever reaches the app.',
    )
  }
  return {
    access: singleWorkspace(apiKey),
    signIn: requested === 'oidc' ? oidcFromEnv() : noSignIn({ appUrl: config.server.appUrl }),
  }
}

/** The Stripe account from the `STRIPE_*` settings, or null without them. */
export const stripeAccountFromEnv = (): StripeAccountOptions | null => {
  const { stripe } = config
  if (!stripe) {
    return null
  }
  return {
    secretKey: stripe.secretKey,
    publishableKey: stripe.publishableKey,
    webhookSecret: stripe.webhookSecret ?? undefined,
  }
}

/**
 * How quotes are paid for: into the business's own Stripe account, from the `STRIPE_*` settings, or
 * undefined without them.
 */
export const paymentsFromEnv = (): QuotingPayments | undefined => {
  const account = stripeAccountFromEnv()
  return account ? stripePayments(account) : undefined
}

/**
 * How people sign in to the one organization of `TOOLPATH_API_KEY`, from the environment. Read when
 * called, not at import, so a server set up in code never trips over these settings.
 */
export const authFromEnv = (): QuotingAuth => {
  const apiKey = config.toolpath.configuredApiKey
  if (!apiKey) {
    throw new Error(
      'Quoting serves one organization: set TOOLPATH_API_KEY to a Toolpath API key of it.',
    )
  }
  return singleWorkspaceFromEnv(apiKey)
}
