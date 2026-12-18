import { describe, expect, it } from 'vitest'
import {
  blankBaseline,
  MACHINING_KEY,
  OTHER_KEY,
  SETUP_CHARGES_KEY,
  toBaselineLines,
} from './adapter'
import { resolveEstimate } from './domain'
import { NEW_LINE_NAME, newUserLine, patchedUserLine } from './user-line'
import { DEFAULT_SETTINGS, EMPTY_ESTIMATE_STATE, type EstimateState } from './types'

const added = (): ReturnType<typeof newUserLine> =>
  newUserLine('a1', 'setup:1', 0, { name: 'Inspection' })

const state = (overrides: Partial<EstimateState> = {}): EstimateState => ({
  ...EMPTY_ESTIMATE_STATE,
  ...overrides,
})

describe('editing a line somebody added', () => {
  it('writes the edit onto the line itself', () => {
    const line = patchedUserLine(patchedUserLine(added(), 'quantity', 4), 'unitPrice', 12.5)

    expect(line.patch).toMatchObject({ name: 'Inspection', quantity: 4, unitPrice: 12.5 })
  })

  it('renames it', () => {
    expect(patchedUserLine(newUserLine('a1', null, 0), 'name', 'Anodising').patch.name).toBe(
      'Anodising',
    )
  })

  it('prices what was typed rather than what the quantity implies', () => {
    const line = patchedUserLine(added(), 'total', 99)

    expect(resolveEstimate([], state({ userLines: [line] })).lines[0]!.total).toBe(99)
  })

  it('goes back to the quantity times the price when the total is cleared', () => {
    const priced = patchedUserLine(patchedUserLine(added(), 'quantity', 3), 'unitPrice', 10)
    const line = patchedUserLine(patchedUserLine(priced, 'total', 99), 'total', undefined)

    expect(resolveEstimate([], state({ userLines: [line] })).lines[0]!.total).toBe(30)
  })

  it('keeps a name and a quantity, which nothing behind it could supply', () => {
    // Clearing a cell on a baseline line brings the analysis's number back. A hand-added line has
    // no analysis behind it, so the two fields the row cannot be read or priced without return to
    // what a new line starts with rather than leaving it nameless and totalling NaN.
    const line = patchedUserLine(patchedUserLine(added(), 'quantity', undefined), 'name', undefined)

    expect(line.patch).toMatchObject({ name: NEW_LINE_NAME, quantity: 1 })
    expect(resolveEstimate([], state({ userLines: [line] })).lines[0]!.total).toBe(0)
  })
})

describe('an edit stored where nothing reads it', () => {
  it('is not how a hand-added line is patched', () => {
    // The regression this module exists for: a user line resolves from its own patch alone, so an
    // edit filed under its `sourceKey` in `patches` is saved and then silently ignored.
    const { lines } = resolveEstimate(
      [],
      state({ userLines: [added()], patches: { 'user:a1': { quantity: 4 } } }),
    )

    expect(lines[0]!.quantity).toBe(1)
  })
})

describe('a line added to a blank estimate', () => {
  const blank = toBaselineLines(blankBaseline('p', 'plan'), DEFAULT_SETTINGS)
  const lineOf = (estimate: ReturnType<typeof resolveEstimate>, key: string) =>
    estimate.lines.find((line) => line.sourceKey === key)!

  it('charges a time typed on Machining Time at the shop rate', () => {
    const estimate = resolveEstimate(
      blank,
      state({ patches: { [MACHINING_KEY]: { durationSeconds: 20 * 60 + 10 } } }),
    )
    // 20m 10s at $150/hr.
    expect(lineOf(estimate, MACHINING_KEY).total).toBe(50.42)
  })

  it('is a time at the shop rate under Machining Time, which then sums those times', () => {
    const lines = [
      patchedUserLine(newUserLine('a', MACHINING_KEY, 0), 'durationSeconds', 1210),
      patchedUserLine(newUserLine('b', MACHINING_KEY, 1), 'durationSeconds', 600),
    ]
    const estimate = resolveEstimate(blank, state({ userLines: lines }))
    expect(lineOf(estimate, 'user:a')).toMatchObject({ valueMode: 'duration', total: 50.42 })
    expect(lineOf(estimate, MACHINING_KEY)).toMatchObject({
      valueMode: 'duration',
      durationSeconds: 1810,
      total: 75.42,
    })
  })

  it('is the next setup at the shop’s setup charge, once for the quote, under Setup Charges', () => {
    expect(
      newUserLine('s', SETUP_CHARGES_KEY, 0, { setupCharge: 85, setupsCharged: 2 }).patch,
    ).toEqual({
      name: 'Setup 3',
      quantity: 1,
      unitPrice: 85,
      totalScope: 'quote',
      parentSourceKey: SETUP_CHARGES_KEY,
    })
  })

  it('is priced at nothing anywhere else', () => {
    expect(newUserLine('o', OTHER_KEY, 0).patch).toEqual({
      name: NEW_LINE_NAME,
      quantity: 1,
      unitPrice: 0,
      parentSourceKey: OTHER_KEY,
    })
  })
})
