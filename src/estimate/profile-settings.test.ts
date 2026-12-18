import { describe, expect, it } from 'vitest'
import type { EstimateProfileSummary, MachineProfileSummary, MaterialSummary } from '../api'
import { DEFAULT_PROFILE_DELIVERIES } from '../quotes/offer'
import { estimateStateFrom, settingsFromProfiles } from './profile-settings'
import { DEFAULT_SETTINGS } from './types'
import { USER_LINE_SORT_BASE } from './user-line'

const HAAS: MachineProfileSummary = {
  id: 'mp1',
  name: 'Haas VF-2',
  maxRpm: 8100,
  toolChangeSeconds: 8,
  processes: ['3axis', '3+2'],
  maxTiltDeg: 110,
}

const LIGHTS_OUT: EstimateProfileSummary = {
  id: 'ep1',
  name: 'Lights out',
  machiningRatePerHour: 210,
  feedOverride: 1,
  nre: 25,
  setupCost: 300,
  templateId: null,
  deliveries: DEFAULT_PROFILE_DELIVERIES,
}

const BAR: MaterialSummary = {
  id: 'm1',
  name: '1018 bar',
  family: 'P',
  pricePerKg: 1.4,
  density: 7850,
  units: 'in',
}

describe('settingsFromProfiles', () => {
  it('prices at the estimate profile’s rates, the material’s stock, in the account’s currency', () => {
    expect(
      settingsFromProfiles({
        estimate: LIGHTS_OUT,
        material: BAR,
        machine: HAAS,
        currency: 'GBP',
      }),
    ).toEqual({
      currency: 'GBP',
      feedOverride: 1,
      ratePerHour: 210,
      setupChargePerSetup: 300,
      toolChangeSeconds: 8,
      nre: 25,
      materialPricePerKg: 1.4,
      materialDensity: 7850,
      materialName: '1018 bar',
    })
  })

  it('inherits the resolved profile until the part takes a value of its own', () => {
    const pricing = {
      estimate: { ...LIGHTS_OUT, feedOverride: 0.85 },
      material: null,
      machine: null,
      currency: 'USD',
    }
    expect(settingsFromProfiles({ ...pricing, feedOverride: null }).feedOverride).toBe(0.85)
    expect(settingsFromProfiles({ ...pricing, feedOverride: 1 }).feedOverride).toBe(1)
    expect(settingsFromProfiles({ ...pricing, estimate: null }).feedOverride).toBe(1)
  })

  it('carries each setup machine’s tool-change time beside the part’s own', () => {
    expect(
      settingsFromProfiles({
        estimate: LIGHTS_OUT,
        material: BAR,
        machine: HAAS,
        toolChangeSecondsByMachine: { mp2: 0 },
        currency: 'USD',
      }),
    ).toMatchObject({ toolChangeSeconds: 8, toolChangeSecondsByMachine: { mp2: 0 } })
  })

  it('prices the stock of a part with no material at nothing rather than at a guess', () => {
    expect(
      settingsFromProfiles({
        estimate: LIGHTS_OUT,
        material: null,
        machine: null,
        currency: 'USD',
      }),
    ).toMatchObject({ materialPricePerKg: 0, materialDensity: 0, materialName: null })
  })

  it('falls back to the default rates when a part’s quote has no estimate profile', () => {
    // A part whose quote's estimate profile was deleted still has to price, at the app's own numbers — and
    // still changes tools as slowly as its machine does.
    expect(
      settingsFromProfiles({
        estimate: null,
        material: BAR,
        machine: HAAS,
        currency: 'USD',
      }),
    ).toMatchObject({
      ratePerHour: DEFAULT_SETTINGS.ratePerHour,
      setupChargePerSetup: DEFAULT_SETTINGS.setupChargePerSetup,
      toolChangeSeconds: 8,
    })
  })

  it('takes the default tool change time for a part with no machine', () => {
    expect(
      settingsFromProfiles({
        estimate: LIGHTS_OUT,
        material: null,
        machine: null,
        currency: 'USD',
      }).toolChangeSeconds,
    ).toBe(DEFAULT_SETTINGS.toolChangeSeconds)
  })
})

describe('estimateStateFrom', () => {
  const line = { id: 'u1', sortOrder: 3, patch: { name: 'Deburr', quantity: 1, unitPrice: 5 } }

  it('keeps every well-formed patch and user line, as stored', () => {
    expect(
      estimateStateFrom({
        quantity: 4,
        patches: { 'setup:0': { enabled: false }, 'other:nre': {} },
        userLines: [line],
      }),
    ).toEqual({
      quantity: 4,
      patches: { 'setup:0': { enabled: false }, 'other:nre': {} },
      userLines: [line],
    })
  })

  it('drops a stored patch that is no object', () => {
    expect(
      estimateStateFrom({
        quantity: 1,
        patches: { kept: { enabled: true }, text: 'off', none: null, list: [1] },
        userLines: [],
      }).patches,
    ).toEqual({ kept: { enabled: true } })
  })

  it.each([
    ['no object', 'Deburr'],
    ['no patch', { id: 'u1', sortOrder: 3 }],
    ['a patch that is no object', { ...line, patch: 'Deburr' }],
  ])('drops a stored user line with %s, keeping the rest', (_, malformed) => {
    expect(
      estimateStateFrom({ quantity: 1, patches: {}, userLines: [malformed, line] }).userLines,
    ).toEqual([line])
  })

  it('keeps a stored user line with no id, giving it one from its place', () => {
    const noId = { sortOrder: 1, patch: { name: 'Deburr', quantity: 1 } }

    expect(
      estimateStateFrom({ quantity: 1, patches: {}, userLines: [line, noId] }).userLines,
    ).toEqual([line, { ...noId, id: 'restored-1' }])
  })

  it('keeps a stored user line with no position, sorting it where a new line would go', () => {
    const noPosition = { ...line, id: 'u2', sortOrder: '3' }

    expect(
      estimateStateFrom({ quantity: 1, patches: {}, userLines: [line, noPosition] }).userLines,
    ).toEqual([line, { ...noPosition, sortOrder: USER_LINE_SORT_BASE + 1 }])
  })
})
