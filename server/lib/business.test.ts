import { beforeEach, describe, expect, it, vi } from 'vitest'
import { manyWorkspacesAccess } from '../auth/workspace-access-test-support'
import { singleWorkspace } from '../auth/single-workspace'
import { Workspace } from '../data/entities/workspace'
import { getBusiness, saveBusiness, type BusinessInfo } from './business'
import { stripePayments } from './payment-setup'
import type { Payouts } from './payouts'
import { fakePayouts } from './payouts-test-support'
import { installPayments } from './stripe'

/*
  The business form: its letterhead for every deployment, and, with payouts, the payments section
  the payouts report beside it. Stripe Connect's own answers are tested with Toolpath's hosted app.
*/

vi.mock('../data/db', () => ({ getDb: async () => ({}) }))

const KEYS = { secretKey: 'sk_test_platform', publishableKey: 'pk_test_platform' }

/** Payments as each kind of deployment takes them. */
const takes = {
  payouts: (payouts: Payouts) =>
    installPayments({ ...stripePayments(KEYS), payouts }, manyWorkspacesAccess()),
  direct: () => installPayments(stripePayments(KEYS), singleWorkspace('tp_key')),
  nothing: () => installPayments(null, singleWorkspace('tp_key')),
}

const LETTERHEAD: BusinessInfo = {
  name: 'Acme Machining',
  address: '1 Mill Road',
  email: 'shop@example.com',
  country: 'US',
  currency: 'USD',
}

/** A workspace as the database holds it, with a `save` that records each write. */
const workspaceWith = (fields: Partial<Workspace> = {}) => {
  const workspace = {
    id: 'workspace-1',
    fromName: null,
    fromAddress: null,
    businessEmail: null,
    country: null,
    currency: 'USD',
    ...fields,
    save: vi.fn(),
  }
  vi.spyOn(Workspace, 'findOne').mockResolvedValue(workspace as unknown as Workspace)
  return workspace
}

beforeEach(() => {
  vi.restoreAllMocks()
  takes.direct()
})

describe('getBusiness', () => {
  it('shows one business only its letterhead: its own Stripe keys take the money', async () => {
    workspaceWith({ fromName: 'Acme Machining', country: 'US' })

    expect(await getBusiness('workspace-1')).toEqual({
      name: 'Acme Machining',
      address: null,
      email: null,
      country: 'US',
      currency: 'USD',
      countryFixed: false,
      payouts: null,
    })
  })

  it('shows no payments section in an app that takes no payments', async () => {
    takes.nothing()
    workspaceWith()

    expect((await getBusiness('workspace-1'))?.payouts).toBeNull()
  })

  it('shows the payments section as the payouts report it', async () => {
    const payouts = fakePayouts({ businessStatus: vi.fn(async () => ({ hasAccount: true })) })
    takes.payouts(payouts)
    workspaceWith()

    expect((await getBusiness('workspace-1'))?.payouts).toEqual({ hasAccount: true })
    expect(payouts.businessStatus).toHaveBeenCalledWith('workspace-1')
  })
})

describe('saveBusiness', () => {
  it('saves only the letterhead for one business', async () => {
    const workspace = workspaceWith()

    expect(await saveBusiness('workspace-1', LETTERHEAD)).toMatchObject({
      name: 'Acme Machining',
      payouts: null,
    })
    expect(workspace).toMatchObject({ fromAddress: '1 Mill Road', country: 'US' })
    expect(workspace.save).toHaveBeenCalledOnce()
  })

  it('tells the payouts once the letterhead is saved', async () => {
    const workspace = workspaceWith()
    const businessSaved = vi.fn(async () => {
      expect(workspace.save).toHaveBeenCalled()
      return null
    })
    takes.payouts(fakePayouts({ businessSaved }))

    await saveBusiness('workspace-1', LETTERHEAD)

    expect(businessSaved).toHaveBeenCalledWith(workspace)
  })

  it('keeps the letterhead and answers the refusal when the payouts refuse', async () => {
    const refusal = { failure: 'stripe_refused', message: 'Stripe refused.' } as const
    takes.payouts(fakePayouts({ businessSaved: vi.fn(async () => refusal) }))
    const workspace = workspaceWith()

    expect(await saveBusiness('workspace-1', LETTERHEAD)).toEqual(refusal)
    expect(workspace.fromName).toBe('Acme Machining')
  })

  it('refuses to move a business whose country the payouts have fixed', async () => {
    takes.payouts(fakePayouts({ countryFixed: async () => true }))
    const workspace = workspaceWith({ country: 'US' })

    expect(await saveBusiness('workspace-1', { ...LETTERHEAD, country: 'CA' })).toBe(
      'country_fixed',
    )
    expect(await saveBusiness('workspace-1', LETTERHEAD)).toMatchObject({
      country: 'US',
      countryFixed: true,
    })
    expect(workspace.save).toHaveBeenCalledOnce()
  })
})
