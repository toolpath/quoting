import { vi } from 'vitest'
import type { Payouts } from './payouts'

/**
 * Payouts that answer as told: every business can be charged for and has nowhere to send money,
 * unless `overrides` says otherwise. Each member is a `vi.fn`, so a test can read its calls.
 */
export const fakePayouts = (overrides: Partial<Payouts> = {}): Payouts => ({
  canCharge: vi.fn(() => Promise.resolve(true)),
  refreshCanCharge: vi.fn(() => Promise.resolve(true)),
  destinationFor: vi.fn(() => Promise.resolve(null)),
  countryFixed: vi.fn(() => Promise.resolve(false)),
  businessStatus: vi.fn(() => Promise.resolve({})),
  businessSaved: vi.fn(() => Promise.resolve(null)),
  registerRoutes: vi.fn(),
  ...overrides,
})
