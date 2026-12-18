import { piecesOf } from '@toolpath/quoting'
import { describe, expect, it } from 'vitest'
import type { EstimateStatePayload, PartSummary, QuoteDetail } from '../../src/api'
import {
  bodyBlockOf,
  estimateResponseOf,
  type PartEstimateResponse,
} from '../../src/estimate/adapter'
import { resolvePayload } from '../../src/estimate/load-estimate'
import type { LinePatch, UserLine } from '../../src/estimate/types'
import { assemblyEstimate } from '../../src/quotes/assembly-estimate'
import { optionCostsFor, type LineSource } from '../../src/quotes/quote-lines'
import { presentationFromQuote, pricedPartOf } from '../../src/quotes/quote-presentation'
import {
  DEFAULT_PROFILE_DELIVERIES,
  customerLines,
  offerOf,
  priceOption,
  type CustomerAssembly,
  type CustomerPart,
} from '../../src/quotes/offer'

/*
  One assembly priced from the same stored estimates as its Estimate page shows it and as the
  customer is offered it: the option checkout (`priceRevision`) charges and the documents
  (`buildQuotePresentation`) print, which both build through `customerAssemblyOf`. They must
  agree to the cent.
*/

const RESPONSE: PartEstimateResponse = {
  partId: 'part',
  planId: 'plan',
  setups: [
    {
      idx: 0,
      direction: { x: 0, y: 0, z: 1 },
      actions: [
        { actionId: 'a', idx: 0, planCase: 'FinishFacing', toolName: 'A', machiningTime: 47 },
      ],
    },
    {
      idx: 1,
      direction: { x: 0, y: 0, z: -1 },
      actions: [{ actionId: 'b', idx: 0, planCase: 'Chamfer2d', toolName: 'B', machiningTime: 13 }],
    },
  ],
}

/** The same part with its second setup on another machine, of a slower tool change. */
const ON_TWO_MACHINES: PartEstimateResponse = {
  ...RESPONSE,
  holds: [
    { key: 'top', name: 'Top', setupIdxs: [0], machineProfileId: 'mill' },
    { key: 'bottom', name: 'Bottom', setupIdxs: [1], machineProfileId: 'slow' },
  ],
}

/** Rates chosen so nothing comes out round: the roll-up's rounding is what is being compared. */
const payloadOf = (
  part: PartSummary,
  patches: Record<string, LinePatch> = {},
): EstimateStatePayload => ({
  stock: { policy: null, profileId: null, version: 0 },
  state: { kind: 'priced', review: 'new', edited: false },
  dfm: null,
  assemblyQuantity: part.assemblyQuantity,
  count: part.count,
  quantity: piecesOf(part.assemblyQuantity, part),
  feedOverride: null,
  patches,
  userLines: [],
  baseline: (part.id === 'bolt' ? ON_TWO_MACHINES : RESPONSE) as unknown as Record<string, unknown>,
  baselineFetchedAt: null,
  completedAt: null,
  locked: false,
  sizeMm: { length: 40, width: 30, height: 20 },
  estimateProfile: {
    id: 'rates',
    name: 'Rates',
    machiningRatePerHour: 97,
    feedOverride: 1,
    nre: 1.11,
    setupCost: 33.33,
    templateId: null,
    deliveries: DEFAULT_PROFILE_DELIVERIES,
  },
  ownEstimateProfileId: null,
  material: null,
  machineProfile: {
    id: 'mill',
    name: 'Mill',
    maxRpm: 10000,
    toolChangeSeconds: 7,
    processes: ['3axis', '3+2'],
    maxTiltDeg: 90,
  },
  toolChangeSecondsByMachine: { mill: 7, slow: 240 },
  toolCrib: [],
  currency: 'USD',
  toolUnits: null,
  offer: null,
  deliveryMode: null,
})

const member = (id: string, shapeCount: number, countOverride: number | null = null) =>
  ({
    id,
    name: id,
    material: null,
    size: null,
    assemblyId: 'frame',
    assemblyName: 'Frame',
    assemblyQuantity: 3,
    shapeCount,
    stockBodiesTaken: 0,
    countOverride,
    count: countOverride ?? shapeCount,
  }) as unknown as PartSummary

const quote = {
  reference: 'Q-1',
  createdAt: '2026-11-06T00:00:00.000Z',
  expiresAt: null,
  fromName: null,
  fromAddress: null,
  customerNote: null,
  customer: { id: 'c', name: 'Acme', contact: null, email: null, phone: null, address: null },
  leadTime: null,
  revision: { number: 1 },
} as unknown as QuoteDetail

const BRACKET = member('bracket', 1)
const BOLT = member('bolt', 4, 3)
const SPACER = member('spacer', 2, 0)
const PATCHES: Record<string, Record<string, LinePatch>> = {
  bolt: { 'group:materials': { totalScope: 'perPart', total: 0.37 } },
}
const payloads = new Map(
  [BRACKET, BOLT, SPACER].map((part) => [part.id, payloadOf(part, PATCHES[part.id])]),
)
const made = [BRACKET, BOLT]

describe('an assembly’s Estimate page against the documents and checkout', () => {
  const page = assemblyEstimate(
    [BRACKET, BOLT, SPACER],
    new Map(
      made.map((part) => [part.id, pricedPartOf(part, resolvePayload(payloads.get(part.id)!))]),
    ),
  )

  /** As `customerAssemblyOf` prices a part, for checkout and the documents alike. */
  const checkoutPart = (part: PartSummary): CustomerPart => {
    const payload = payloads.get(part.id)!
    const pieces = piecesOf(part.assemblyQuantity, part)
    const source: LineSource = {
      response: estimateResponseOf(payload.baseline),
      settings: resolvePayload(payload).settings,
      sizeMm: payload.sizeMm,
      body: bodyBlockOf(payload),
      state: {
        quantity: pieces,
        patches: payload.patches as Record<string, LinePatch>,
        userLines: payload.userLines as Array<UserLine>,
      },
    }
    const costs = optionCostsFor(source, pieces)
    return {
      partId: part.id,
      name: part.name,
      count: part.count,
      // Never saved, so the part offers its pieces at its profile's Standard delivery.
      offer: offerOf(null, {
        assemblyQuantity: part.assemblyQuantity,
        count: part.count,
        inAssembly: true,
        profile: DEFAULT_PROFILE_DELIVERIES,
      }),
      totalOf: (option, quantity) =>
        priceOption(costs, quantity.quantity, quantity.discountPercent, option).total,
    }
  }

  const frame = (): CustomerAssembly => ({
    id: 'frame',
    name: 'Frame',
    single: false,
    deliveryMode: null,
    parts: made.map(checkoutPart),
  })

  it('prices the assembly as the documents’ line for it, to the cent', () => {
    const [line] = presentationFromQuote(quote, null, 'USD', customerLines([frame()]), []).options
    const [option] = line!.options
    expect(page.price).not.toBeNull()
    expect(page.price?.total).toBe(option!.total)
    // Each part's row is its row under the assembly's option on the documents.
    expect(
      page.rows.flatMap(({ line: row, pieces }) =>
        row ? [{ id: row.id, pieces, amount: row.total }] : [],
      ),
    ).toEqual(option!.parts.map(({ id, pieces, amount }) => ({ id, pieces, amount })))
  })

  it('prices the assembly as checkout charges it, to the cent', () => {
    const [line] = customerLines([frame()])
    const [option] = line!.options
    expect(page.price?.total).toBe(option!.total)
    expect(page.rows.flatMap(({ line: row }) => (row ? [row.total] : []))).toEqual(
      option!.parts.map((part) => part.amount),
    )
  })

  it('leaves a part counted 0 out of all three', () => {
    expect(page.rows.find((row) => row.part.id === 'spacer')).toMatchObject({
      made: false,
      line: null,
    })
  })
})
