import { describe, expect, it } from 'vitest'
import {
  groupTokenChoices,
  insertTokenChoice,
  nextSuggestionIndex,
  tokenQueryAt,
} from './token-autocomplete'

describe('template token autocomplete', () => {
  it('discovers and filters variables by token name or readable label', () => {
    const all = tokenQueryAt('Hello {{', 8, false)
    expect(all?.choices.some((choice) => choice.key === 'customerName')).toBe(true)
    expect(all?.choices.some((choice) => choice.key === 'logo')).toBe(false)
    expect(tokenQueryAt('{{logo', 6, true)?.choices.map((choice) => choice.key)).toContain('logo')
    expect(all?.choices.some((choice) => choice.kind === 'table')).toBe(false)
    expect(tokenQueryAt('{{shop', 6, false)?.choices.map((choice) => choice.key)).toContain(
      'senderName',
    )
    expect(tokenQueryAt('{{customern', 11, false)?.choices[0]!.key).toBe('customerName')
  })

  it('offers tables only on an otherwise empty body line', () => {
    expect(tokenQueryAt('  {{quote', 9, true)?.choices.map((choice) => choice.key)).toContain(
      'quotePricing',
    )
    expect(
      tokenQueryAt('See {{quote', 11, true)?.choices.map((choice) => choice.key),
    ).not.toContain('quotePricing')
    expect(
      tokenQueryAt('  {{quote}} afterwards', 9, true)?.choices.map((choice) => choice.key),
    ).not.toContain('quotePricing')
    expect(tokenQueryAt('  {{quote', 9, false)?.choices.map((choice) => choice.key)).not.toContain(
      'quotePricing',
    )
  })

  it('no longer offers the sections that draw nothing', () => {
    const keys = (tokenQueryAt('{{', 2, true)?.choices ?? []).map((choice) => choice.key)
    for (const retired of ['priceBreaks', 'costBreakdown', 'pricingSummary']) {
      expect(keys).not.toContain(retired)
    }
    expect(keys).toEqual(expect.arrayContaining(['quotePricing', 'items', 'charges']))
  })

  it('groups available suggestions in quote order with a description and source', () => {
    const query = tokenQueryAt('{{', 2, true)
    const groups = groupTokenChoices(query?.choices ?? [])
    expect(groups.map((group) => group.label)).toEqual([
      'Quote details',
      'Your shop',
      'Customer',
      'Quote sections',
    ])
    expect(groups.find((group) => group.key === 'sections')?.choices[0]!.choice.key).toBe(
      'quotePricing',
    )
    expect(groups.flatMap((group) => group.choices.map(({ index }) => index))).toEqual(
      query?.choices.map((_, index) => index),
    )
    expect(query?.choices.find((choice) => choice.key === 'customerName')).toMatchObject({
      group: 'customer',
      source: 'Customer record',
      description: 'The customer receiving this quote.',
    })
    expect(groups.find((group) => group.key === 'quote')?.choices.at(-1)?.choice.key).toBe(
      'paymentLink',
    )
    expect(groups.find((group) => group.key === 'sections')?.choices.at(-1)?.choice.key).toBe(
      'grandTotal',
    )
    expect(
      groupTokenChoices(tokenQueryAt('{{', 2, false)?.choices ?? [])
        .find((group) => group.key === 'sections')
        ?.choices.map(({ choice }) => choice.key),
    ).toEqual(['grandTotal'])
  })

  it('finds a relevant section by its description or source', () => {
    const shipping = '{{shipping'
    expect(
      tokenQueryAt(shipping, shipping.length, true)?.choices.map((choice) => choice.key),
    ).toEqual(['charges'])
    const settings = '{{settings'
    expect(
      tokenQueryAt(settings, settings.length, false)?.choices.map((choice) => choice.key),
    ).toEqual(['senderEmail'])
  })

  it('replaces the token under the caret without duplicating closing braces', () => {
    const value = 'For {{customern}} today'
    const query = tokenQueryAt(value, 15, false)
    const choice = query?.choices.find((candidate) => candidate.key === 'customerName')
    expect(query).not.toBeNull()
    expect(choice).toBeDefined()
    expect(insertTokenChoice(value, query!, choice!)).toEqual({
      value: 'For {{customerName}} today',
      caret: 20,
    })
  })

  it('cycles keyboard selection and stops suggesting after a completed token', () => {
    expect(nextSuggestionIndex('ArrowDown', 2, 3)).toBe(0)
    expect(nextSuggestionIndex('ArrowUp', 0, 3)).toBe(2)
    expect(tokenQueryAt('{{customerName}}', 16, false)).toBeNull()
  })
})
