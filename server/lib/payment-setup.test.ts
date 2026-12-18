import { describe, expect, it } from 'vitest'
import { manyWorkspacesAccess } from '../auth/workspace-access-test-support'
import { singleWorkspace } from '../auth/single-workspace'
import { checkPayments, stripePayments } from './payment-setup'
import { fakePayouts } from './payouts-test-support'
import { installedPayouts, installPayments, paymentsEnabled } from './stripe'

const KEYS = { secretKey: ' sk_test ', publishableKey: 'pk_test' }

describe('stripePayments', () => {
  it('pays one business into its own account, with no webhook unless given its secret', () => {
    expect(stripePayments(KEYS)).toEqual({
      stripe: { secretKey: 'sk_test', publishableKey: 'pk_test', webhookSecret: null },
      payouts: null,
    })
  })

  it('names the setting that is missing', () => {
    expect(() => stripePayments({ ...KEYS, publishableKey: ' ' })).toThrow(
      'publishableKey (STRIPE_PUBLISHABLE_KEY)',
    )
  })
})

/** Payments into the platform's account, paid out to each business. */
const withPayouts = () => ({ ...stripePayments(KEYS), payouts: fakePayouts() })

describe('checkPayments', () => {
  it('refuses payouts in an app that serves one organization', () => {
    expect(() => checkPayments(withPayouts(), singleWorkspace('tp_key'))).toThrow(
      'build them with stripePayments, without payouts',
    )
  })

  it('refuses one account for the many businesses of an app that serves many', () => {
    expect(() => checkPayments(stripePayments(KEYS), manyWorkspacesAccess())).toThrow(
      'its payments need payouts',
    )
  })

  it('lets any app take no payments', () => {
    expect(() => checkPayments(null, singleWorkspace('tp_key'))).not.toThrow()
    expect(() => checkPayments(null, manyWorkspacesAccess())).not.toThrow()
  })
})

describe('installPayments', () => {
  it('follows the payments the server was built with', () => {
    installPayments(stripePayments(KEYS), singleWorkspace('tp_key'))
    expect([paymentsEnabled(), installedPayouts()]).toEqual([true, null])

    const payments = withPayouts()
    installPayments(payments, manyWorkspacesAccess())
    expect([paymentsEnabled(), installedPayouts()]).toEqual([true, payments.payouts])

    installPayments(null, manyWorkspacesAccess())
    expect([paymentsEnabled(), installedPayouts()]).toEqual([false, null])
  })

  it('installs nothing it refuses', () => {
    installPayments(null, singleWorkspace('tp_key'))

    expect(() => installPayments(withPayouts(), singleWorkspace('tp_key'))).toThrow(
      /takes payments into its own Stripe account/,
    )
    expect(paymentsEnabled()).toBe(false)
  })
})
